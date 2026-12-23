// cspell:word forcesave
import {check} from '@augment-vir/assert';
import {HttpStatus, type MaybePromise, type SelectFrom} from '@augment-vir/common';
import {convertDuration} from 'date-vir';
import {createReadStream} from 'node:fs';
import {access} from 'node:fs/promises';
import {basename, join} from 'node:path';
import {buffer} from 'node:stream/consumers';
import {pipeline} from 'node:stream/promises';
import {assertWrapValidShape, defineShape, optionalShape} from 'object-shape-tester';
import {limitByteSize} from 'update-vir';
import {buildUrl, parseUrl} from 'url-vir';
import {findDocumentId} from '../document-path.js';
import {saveRefusals} from '../save-refusal.js';
import {replaceFile} from '../util/replace-file.js';
import {
    AppRoute,
    RequestError,
    RouteAccess,
    type RouteContext,
    type RouteDefinition,
} from './app-route.js';
import {
    type DocumentFormat,
    Editor,
    findDocumentFormat,
    findFileExtension,
    maxDocumentSize,
} from './document-formats.js';
import {canModifyPath, findSaveRefusal} from './file-permissions.js';
import {escapeHtml, sendHtml} from './html.js';
import {sendImage} from './image-routes.js';
import {readDocumentFromUrl, readRequestedPath, readStoredFileName} from './requested-paths.js';
import {buildDocumentUrl, sendJson, wrapFileErrors} from './route-helpers.js';

/** The `status` of a Euro-Office save callback. */
enum DocumentStatus {
    Editing = 1,
    ReadyToSave = 2,
    SaveFailed = 3,
    ClosedUnchanged = 4,
    ForceSaved = 6,
    ForceSaveFailed = 7,
}

const documentStatuses: Readonly<
    Record<
        DocumentStatus,
        {
            hasSavedFile: boolean;
            /** Every editor has closed the document, so its editing session is over. */
            isSessionEnd: boolean;
            /** Its `users` lists everyone in the session, not just the last to edit. */
            listsEditors: boolean;
        }
    >
> = {
    [DocumentStatus.Editing]: {
        hasSavedFile: false,
        isSessionEnd: false,
        listsEditors: true,
    },
    [DocumentStatus.ReadyToSave]: {
        hasSavedFile: true,
        isSessionEnd: true,
        listsEditors: false,
    },
    [DocumentStatus.SaveFailed]: {
        hasSavedFile: false,
        isSessionEnd: true,
        listsEditors: false,
    },
    [DocumentStatus.ClosedUnchanged]: {
        hasSavedFile: false,
        isSessionEnd: true,
        listsEditors: false,
    },
    [DocumentStatus.ForceSaved]: {
        hasSavedFile: true,
        isSessionEnd: false,
        listsEditors: false,
    },
    [DocumentStatus.ForceSaveFailed]: {
        hasSavedFile: false,
        isSessionEnd: false,
        listsEditors: false,
    },
};

const callbackBodyShape = defineShape({
    status: 0,
    url: optionalShape('', {
        alsoUndefined: true,
    }),
    users: optionalShape([''], {
        alsoUndefined: true,
    }),
});

const fileRequestShape = defineShape({
    url: '',
});

type DocumentRoute = AppRoute.Root | AppRoute.Document | AppRoute.File | AppRoute.Callback;

type EditorPageParams<Format extends DocumentFormat> = Readonly<
    SelectFrom<
        RouteContext,
        {response: true; internalOrigin: true; authClient: true; editingSessions: true}
    > & {
        name: string;
        fileId: string;
        userName: string;
        /** The user may open the document but not change it. */
        isReadOnly: boolean;
        format: Format;
    }
>;

/** Sends the page that opens a document in its {@link Editor}. */
const editorPages: {
    [Type in Editor]: (
        params: EditorPageParams<Extract<DocumentFormat, {editor: Type}>>,
    ) => MaybePromise<void>;
} = {
    [Editor.EuroOffice]: sendEuroOfficeEditorPage,
    [Editor.Markdown]: sendMarkdownEditorPage,
};

/** The editing session of `name`, unless it is for another file that had the name before. */
function findEditingSession({
    name,
    fileId,
    editingSessions,
}: Readonly<
    SelectFrom<RouteContext, {editingSessions: true}> & {
        name: string;
        fileId: string;
    }
>) {
    const session = editingSessions.get(name);
    return session?.fileId === fileId ? session : undefined;
}

async function sendEuroOfficeEditorPage({
    response,
    name,
    fileId,
    userName,
    isReadOnly,
    format,
    internalOrigin,
    authClient,
    editingSessions,
}: EditorPageParams<Extract<DocumentFormat, {editor: Editor.EuroOffice}>>) {
    const session = findEditingSession({
        name,
        fileId,
        editingSessions,
    }) || {
        fileId,
        key: globalThis.crypto.randomUUID(),
        hasEditor: false,
        userNames: [],
    };
    /**
     * DocService never reports a viewer leaving, so a session that only had viewers would never
     * end, and its key would keep opening the file as it was then.
     */
    if (!isReadOnly) {
        editingSessions.set(name, session);
    }
    const editorConfig = {
        document: {
            fileType: findFileExtension(name).slice(1),
            key: session.key,
            title: basename(name),
            url: buildDocumentUrl({
                route: AppRoute.File,
                name,
                origin: internalOrigin,
            }),
            /** DocService refuses changes from an editor whose token has none of these. */
            permissions: {
                edit: !isReadOnly,
                review: !isReadOnly,
                comment: !isReadOnly,
                fillForms: !isReadOnly,
            },
        },
        documentType: format.euroOfficeType,
        editorConfig: {
            mode: isReadOnly ? 'view' : 'edit',
            callbackUrl: buildDocumentUrl({
                route: AppRoute.Callback,
                name,
                fileId,
                origin: internalOrigin,
            }),
            user: {
                id: userName,
                name: userName,
            },
            customization: {
                features: {
                    featuresTips: false,
                },
                forcesave: true,
                logo: {
                    url: AppRoute.List,
                },
            },
        },
        height: '100%',
        width: '100%',
    };
    const signedConfig = {
        ...editorConfig,
        token: await authClient.signBrowserToken(editorConfig),
    };
    sendHtml(response, {
        title: basename(name),
        head: [
            '<style>html, body {margin: 0; height: 100%;}</style>',
            '<script src="/web-apps/apps/api/documents/api.js"></script>',
            `<script type="module" src="${AppRoute.EuroOfficeScript}"></script>`,
        ].join(''),
        body: `<div id="editor" data-name="${escapeHtml(name)}" data-config="${escapeHtml(JSON.stringify(signedConfig))}"></div>`,
    });
}

function sendMarkdownEditorPage({
    response,
    name,
    fileId,
    userName,
    isReadOnly,
}: EditorPageParams<Extract<DocumentFormat, {editor: Editor.Markdown}>>) {
    sendHtml(response, {
        title: basename(name),
        head: [
            '<style>html, body {margin: 0; height: 100%;} body {display: flex; flex-direction: column;} main {display: flex; flex-grow: 1; min-height: 0;} #editor, #preview {flex-grow: 1; flex-basis: 0; min-width: 0;} #preview {border: none; border-left: 1px solid rgb(128 128 128 / 40%);} .cm-scroller {overflow: auto;}</style>',
            `<script type="module" src="${AppRoute.MarkdownScript}"></script>`,
        ].join(''),
        body: `<main><div id="editor" data-name="${escapeHtml(name)}" data-file-id="${escapeHtml(fileId)}" data-user="${escapeHtml(userName)}"${isReadOnly ? ' data-read-only' : ''}></div></main>`,
    });
}

/** Reads the document that DocService saved at `savedUrl`. */
async function downloadSavedDocument({
    name,
    savedUrl,
    internalOrigin,
}: Readonly<{name: string; savedUrl: string; internalOrigin: string}>) {
    /**
     * DocService links the saved document on whichever host and protocol the editor reached it on,
     * but serves it from this same process, so only its path and query are kept.
     */
    const savedFileUrl = parseUrl(savedUrl);
    const download = await fetch(
        buildUrl(internalOrigin, {
            pathname: savedFileUrl.pathname,
            search: savedFileUrl.search,
        }).href,
        {
            signal: AbortSignal.timeout(
                convertDuration(
                    {
                        minutes: 2,
                    },
                    {
                        milliseconds: true,
                    },
                ).milliseconds,
            ),
        },
    );
    if (!download.ok || !download.body) {
        throw new Error(`Downloading the saved ${name} failed with ${download.status}.`);
    }
    /** Read in full first, so a failed download leaves the file as it was. */
    return await buffer(
        limitByteSize({
            chunks: download.body,
            maxSize: maxDocumentSize,
            tooLargeMessage: `The saved ${name} is too large.`,
        }),
    );
}

/** Opens, loads, and saves the documents in the documents folder. */
export const documentsRoutes = {
    /** The address `npx office-vir` opens, which has no page of its own. */
    [AppRoute.Root]: {
        access: RouteAccess.Public,
        handle({response}) {
            response
                .writeHead(HttpStatus.Found, {
                    location: AppRoute.List,
                })
                .end();
        },
    },
    /** Opens a document in its editor, or shows an image, which has none. */
    [AppRoute.Document]: {
        access: RouteAccess.Session,
        async handle({url, documentsDir, userName, userRole, fileRecords, ...context}) {
            const fileId = findDocumentId(url.pathname);
            const pathKey = fileId && (await fileRecords.findPathKey(fileId));
            if (!pathKey) {
                throw new RequestError({
                    status: HttpStatus.NotFound,
                    message: 'This file does not exist. It may have been moved to the trash.',
                });
            }
            const name = await readRequestedPath({
                documentsDir,
                rawPath: pathKey,
            });
            const format = findDocumentFormat(name);
            if (!format) {
                await sendImage({
                    ...context,
                    documentsDir,
                    rawPath: name,
                });
                return;
            }
            await wrapFileErrors(name, () => access(join(documentsDir, name)));
            /** Each page takes the format of its own editor. */
            await (
                editorPages[format.editor] satisfies (
                    params: EditorPageParams<never>,
                ) => MaybePromise<void> as (
                    params: EditorPageParams<DocumentFormat>,
                ) => MaybePromise<void>
            )({
                ...context,
                name,
                fileId,
                userName,
                isReadOnly: !(await canModifyPath({
                    path: name,
                    documentsDir,
                    userName,
                    userRole,
                    fileRecords,
                })),
                format,
            });
        },
    },
    [AppRoute.File]: {
        access: RouteAccess.DocService,
        async handle({response, url, documentsDir, docServicePayload}) {
            const name = await readStoredFileName({
                documentsDir,
                url,
            });
            // eslint-disable-next-line @virmator/prefer-parse-url -- `readStoredFileName` reads `searchParams` from a `URL`.
            const signedUrl = new URL(
                assertWrapValidShape(docServicePayload, fileRequestShape).url,
            );
            if (
                signedUrl.pathname !== AppRoute.File ||
                (await readStoredFileName({
                    documentsDir,
                    url: signedUrl,
                })) !== name
            ) {
                throw new Error(`DocService's token does not cover loading ${name}.`);
            }
            response.writeHead(HttpStatus.Ok, {
                'content-type': 'application/octet-stream',
            });
            await pipeline(createReadStream(join(documentsDir, name)), response);
        },
    },
    [AppRoute.Callback]: {
        access: RouteAccess.DocService,
        async handle({
            response,
            url,
            dataDir,
            documentsDir,
            internalOrigin,
            docServicePayload,
            editingSessions,
            fileRecords,
        }) {
            const {name} = await readDocumentFromUrl({
                documentsDir,
                url,
            });
            const fileId = url.searchParams.get('fileId') || '';
            /** The token's copy of the body, since the body itself is unsigned. */
            const body = assertWrapValidShape(docServicePayload, callbackBodyShape);
            const status = check.isEnumValue(body.status, DocumentStatus)
                ? documentStatuses[body.status]
                : undefined;
            const savedUrl = status?.hasSavedFile ? body.url : undefined;
            const contents =
                savedUrl &&
                (await downloadSavedDocument({
                    name,
                    savedUrl,
                    internalOrigin,
                }));
            /** Right before the write, since the download can take a while. */
            const refusal = await findSaveRefusal({
                path: name,
                fileId,
                editorNames: contents
                    ? [
                          ...(findEditingSession({
                              name,
                              fileId,
                              editingSessions,
                          })?.userNames || []),
                          ...(body.users || []),
                      ]
                    : undefined,
                dataDir,
                documentsDir,
                fileRecords,
            });
            if (contents && !refusal) {
                await replaceFile({
                    filePath: join(documentsDir, name),
                    contents,
                });
            }
            /** Only after the save, so the next editor to open gets a new key and the saved file. */
            const session = findEditingSession({
                name,
                fileId,
                editingSessions,
            });
            if (session && status?.isSessionEnd) {
                editingSessions.delete(name);
            } else if (session) {
                editingSessions.set(name, {
                    ...session,
                    hasEditor: true,
                    userNames: status?.listsEditors && body.users ? body.users : session.userNames,
                });
            }
            if (refusal) {
                /** DocService warns the document's editors about any answer but success. */
                throw new RequestError(saveRefusals[refusal]);
            }
            sendJson(response, {
                error: 0,
            });
        },
    },
} as const satisfies Record<DocumentRoute, RouteDefinition>;
