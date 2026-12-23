// cspell:word nosniff
import {assertWrap, check} from '@augment-vir/assert';
import {
    convertByteSize,
    createUuidV4,
    HttpStatus,
    removeDuplicates,
    type SelectFrom,
    wrapInTry,
} from '@augment-vir/common';
import {getNowInIsoString} from 'date-vir';
import {constants, createReadStream, createWriteStream} from 'node:fs';
import {copyFile, link, lstat, mkdir, readdir, rename, rm, stat, writeFile} from 'node:fs/promises';
import {basename, dirname, join, relative} from 'node:path';
import {buffer} from 'node:stream/consumers';
import {pipeline} from 'node:stream/promises';
import {limitByteSize} from 'update-vir';
import {DataEntry, newFileTemplateDir} from '../file-paths.js';
import {type createdDocumentShape, type libraryShape} from '../library-api.js';
import {postRequestShapes} from '../post-request-shapes.js';
import {isPathWithin, toPathKey} from '../util/path-key.js';
import {
    type AccessGrant,
    AppRoute,
    RequestError,
    RouteAccess,
    type RouteContext,
    type RouteDefinition,
} from './app-route.js';
import {
    assertNoReservedCharacter,
    Editor,
    findDocumentFormat,
    findFileExtension,
    findImageContentType,
    isStoredFile,
    maxDocumentSize,
    maxImageSize,
} from './document-formats.js';
import {assertCanModifyPath, findReadOnlyPaths} from './file-permissions.js';
import {imageSniffSize, sniffImageContentType} from './image-content.js';
import {rewriteMovedLinks} from './markdown-link-index.js';
import {namingQueue} from './naming-queue.js';
import {readDocument, readRequestedPath, readStoredFileName} from './requested-paths.js';
import {
    assertFile,
    assertPost,
    readJsonRequest,
    sendJson,
    wrapFileErrors,
} from './route-helpers.js';
import {listSafeEntries} from './safe-entries.js';
import {getFirstAdminName, getOwnerName} from './users.js';

type LibraryRoute =
    | AppRoute.Library
    | AppRoute.CreateDocument
    | AppRoute.CreateFolder
    | AppRoute.Upload
    | AppRoute.Download
    | AppRoute.Move
    | AppRoute.Trash;

type OpenDocumentsParams = Readonly<
    SelectFrom<RouteContext, {editingSessions: true; markdownSessions: true}>
>;

/** Writes the empty document `filePath`, refusing to replace one that exists. */
const documentCreators: Readonly<Record<Editor, (filePath: string) => Promise<void>>> = {
    async [Editor.EuroOffice](filePath) {
        await copyFile(
            join(newFileTemplateDir, 'default', `new${findFileExtension(filePath)}`),
            filePath,
            constants.COPYFILE_EXCL,
        );
    },
    async [Editor.Markdown](filePath) {
        await writeFile(filePath, '', {
            flag: 'wx',
        });
    },
};

/** The leading bytes of the file at `filePath`, as many as tell which kind of image it is. */
async function readFileHead(filePath: string) {
    return await buffer(
        createReadStream(filePath, {
            start: 0,
            end: imageSniffSize.bytes - 1,
        }),
    );
}

/** Every document open in an editor, with who has it open. */
function listOpenDocuments({editingSessions, markdownSessions}: OpenDocumentsParams) {
    return [
        ...[...editingSessions]
            .filter(
                ([
                    ,
                    session,
                ]) => session.hasEditor,
            )
            .map(
                ([
                    name,
                    session,
                ]) => {
                    return {
                        name,
                        userNames: session.userNames,
                    };
                },
            ),
        ...markdownSessions.listOpenDocuments(),
    ];
}

/**
 * Refuses to move or trash `path` while it, or a document inside it, is open in an editor. The
 * editors load and save their document by its name, so they would lose it.
 */
function assertNotOpen({path, ...params}: OpenDocumentsParams & Readonly<{path: string}>) {
    const openDocument = listOpenDocuments(params).find(({name}) => {
        return isPathWithin({
            path: name,
            parent: path,
        });
    });
    if (openDocument) {
        throw new RequestError({
            status: HttpStatus.Conflict,
            message: `'${openDocument.name}' is open in an editor. Close it first.`,
        });
    }
}

/**
 * Forgets the sessions of `path`, and of the documents inside it, once it has moved away. A session
 * no editor joined would hand the next editor page the old file's key.
 */
function forgetSessions({
    path,
    editingSessions,
}: Readonly<SelectFrom<RouteContext, {editingSessions: true}> & {path: string}>) {
    [...editingSessions.keys()]
        .filter((name) => {
            return isPathWithin({
                path: name,
                parent: path,
            });
        })
        .forEach((name) => editingSessions.delete(name));
}

/**
 * The names of the markdown documents that are `path` or inside the folder `path`, which is stored
 * at `filePath`.
 */
async function listMarkdownDocuments({
    path,
    filePath,
    isDirectory,
}: Readonly<{path: string; filePath: string; isDirectory: boolean}>) {
    return (
        isDirectory
            ? (
                  await readdir(filePath, {
                      recursive: true,
                      withFileTypes: true,
                  })
              )
                  .filter((entry) => entry.isFile())
                  .map((entry) => {
                      return join(path, relative(filePath, join(entry.parentPath, entry.name)));
                  })
            : [path]
    ).filter((name) => findDocumentFormat(name)?.editor === Editor.Markdown);
}

/**
 * Stores a new document, image, or folder and makes `userName` its owner, refusing a name that
 * nothing new may have. `write` resolves the name, stores the entry, and gives the path it is
 * stored at. It runs in {@link namingQueue}. Gives the id of the new entry.
 */
async function createEntry({
    rawPath,
    userName,
    dataDir,
    fileRecords,
    write,
}: Readonly<
    SelectFrom<RouteContext, {dataDir: true; fileRecords: true}> &
        SelectFrom<AccessGrant[RouteAccess.Session], {userName: true}> & {
            rawPath: string;
            write: () => Promise<string>;
        }
>) {
    assertNoReservedCharacter(rawPath);
    return await namingQueue.add(async () => {
        return await fileRecords.record({
            path: await write(),
            userName: await getOwnerName({
                dataDir,
                userName,
            }),
        });
    });
}

/**
 * Every entry of the documents folder that a request can reach or not, and each reachable document
 * and image with its record. Runs in {@link namingQueue}, since a record added for a file that is
 * moving at the same time would take the path its own record is moving to.
 */
async function listLibrary({
    dataDir,
    documentsDir,
    fileRecords,
}: Readonly<SelectFrom<RouteContext, {dataDir: true; documentsDir: true; fileRecords: true}>>) {
    return await namingQueue.add(async () => {
        const entries = await listSafeEntries(documentsDir);
        const files = (
            await Promise.all(
                entries
                    .filter(({entry, path, isShadowed}) => {
                        return !isShadowed && entry.isFile() && isStoredFile(path);
                    })
                    .map(async ({path}) => {
                        /** A document deleted since it was listed is left out. */
                        const stats = await stat(join(documentsDir, path)).catch(() => undefined);
                        return (
                            stats && {
                                path,
                                stats,
                                /** Some file systems have no birth time and give 0. */
                                createdAt: stats.birthtimeMs ? stats.birthtime : stats.mtime,
                            }
                        );
                    }),
            )
        ).filter(check.isTruthy);
        const records = await fileRecords.ensureRecords({
            files,
            defaultOwnerName: await getFirstAdminName(dataDir),
        });
        return {
            entries,
            files: files.map(({path, stats}, index) => {
                return {
                    path,
                    stats,
                    record: assertWrap.isDefined(records[index]),
                };
            }),
        };
    });
}

/** The routes the home page uses to browse and change the documents folder. */
export const libraryRoutes = {
    [AppRoute.Library]: {
        access: RouteAccess.Session,
        async handle({
            response,
            dataDir,
            documentsDir,
            editingSessions,
            markdownSessions,
            userName,
            userRole,
            fileRecords,
        }) {
            const {entries, files} = await listLibrary({
                dataDir,
                documentsDir,
                fileRecords,
            });
            const openDocuments = listOpenDocuments({
                editingSessions,
                markdownSessions,
            });
            sendJson(response, {
                folders: entries
                    .filter(({entry, isShadowed}) => !isShadowed && entry.isDirectory())
                    .map(({path}) => path),
                documents: files.map(({path, stats, record}) => {
                    return {
                        ...record,
                        createdAt: record.createdAt.getTime(),
                        name: path,
                        size: {
                            bytes: stats.size,
                        },
                        modifiedAt: stats.mtimeMs,
                        userNames: removeDuplicates(
                            openDocuments.find(({name}) => {
                                return toPathKey(name) === toPathKey(path);
                            })?.userNames || [],
                        ),
                    };
                }),
                readOnlyPaths: [
                    ...(await findReadOnlyPaths({
                        paths: entries.map(({path}) => path),
                        userName,
                        userRole,
                        fileRecords,
                    })),
                ],
            } satisfies typeof libraryShape.runtimeType);
        },
    },
    [AppRoute.CreateDocument]: {
        access: RouteAccess.Session,
        async handle({request, response, dataDir, documentsDir, userName, fileRecords}) {
            const body = await readJsonRequest({
                request,
                shape: postRequestShapes[AppRoute.CreateDocument],
            });
            const id = await createEntry({
                rawPath: body.name,
                userName,
                dataDir,
                fileRecords,
                async write() {
                    const {name, format} = await readDocument({
                        documentsDir,
                        rawPath: body.name,
                    });
                    await wrapFileErrors(name, () => {
                        return documentCreators[format.editor](join(documentsDir, name));
                    });
                    return name;
                },
            });
            sendJson(response, {
                id,
            } satisfies typeof createdDocumentShape.runtimeType);
        },
    },
    [AppRoute.CreateFolder]: {
        access: RouteAccess.Session,
        async handle({request, response, dataDir, documentsDir, userName, fileRecords}) {
            const body = await readJsonRequest({
                request,
                shape: postRequestShapes[AppRoute.CreateFolder],
            });
            await createEntry({
                rawPath: body.name,
                userName,
                dataDir,
                fileRecords,
                async write() {
                    const name = await readRequestedPath({
                        documentsDir,
                        rawPath: body.name,
                    });
                    await wrapFileErrors(name, () => mkdir(join(documentsDir, name)));
                    return name;
                },
            });
            response.writeHead(HttpStatus.NoContent).end();
        },
    },
    /** Takes the file as the raw body, and its name as the `name` query parameter. */
    [AppRoute.Upload]: {
        access: RouteAccess.Session,
        async handle({request, response, url, dataDir, documentsDir, userName, fileRecords}) {
            assertPost(request);
            const requestedName = await readStoredFileName({
                documentsDir,
                url,
            });
            const imageContentType = findImageContentType(requestedName);
            const maxSize = imageContentType ? maxImageSize : maxDocumentSize;
            if (
                Number(request.headers['content-length']) >
                convertByteSize(maxSize, {
                    bytes: true,
                }).bytes
            ) {
                throw new RequestError({
                    status: HttpStatus.PayloadTooLarge,
                    message: `'${requestedName}' is too large.`,
                });
            }
            /** Hidden, so the documents list skips it until it is complete. */
            const temporaryPath = join(
                documentsDir,
                dirname(requestedName),
                `.upload-${createUuidV4()}`,
            );
            try {
                await wrapFileErrors(requestedName, async () => {
                    await pipeline(
                        limitByteSize({
                            chunks: request,
                            maxSize,
                            tooLargeMessage: `'${requestedName}' is too large.`,
                        }),
                        createWriteStream(temporaryPath, {
                            flags: 'wx',
                        }),
                    );
                });
                if (
                    imageContentType &&
                    imageContentType !== sniffImageContentType(await readFileHead(temporaryPath))
                ) {
                    throw new RequestError({
                        status: HttpStatus.UnsupportedMediaType,
                        message: `'${requestedName}' does not hold the kind of image its name says.`,
                    });
                }
                await createEntry({
                    rawPath: requestedName,
                    userName,
                    dataDir,
                    fileRecords,
                    async write() {
                        /** Again, since another request may have taken the name during the upload. */
                        const name = await readStoredFileName({
                            documentsDir,
                            url,
                        });
                        await wrapFileErrors(name, () => {
                            /**
                             * Unlike `rename`, `link` refuses to replace a document that has this
                             * name.
                             */
                            return link(temporaryPath, join(documentsDir, name));
                        });
                        return name;
                    },
                });
            } finally {
                await rm(temporaryPath, {
                    force: true,
                });
            }
            response.writeHead(HttpStatus.NoContent).end();
        },
    },
    [AppRoute.Download]: {
        access: RouteAccess.Session,
        async handle({response, url, documentsDir}) {
            const name = await readStoredFileName({
                documentsDir,
                url,
            });
            const filePath = join(documentsDir, name);
            await assertFile({
                name,
                filePath,
            });
            response.writeHead(HttpStatus.Ok, {
                'content-type': 'application/octet-stream',
                'x-content-type-options': 'nosniff',
                'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(basename(name))}`,
            });
            await pipeline(createReadStream(filePath), response);
        },
    },
    [AppRoute.Move]: {
        access: RouteAccess.Session,
        async handle({
            request,
            response,
            documentsDir,
            editingSessions,
            markdownSessions,
            markdownLinks,
            userName,
            userRole,
            fileRecords,
        }) {
            const body = await readJsonRequest({
                request,
                shape: postRequestShapes[AppRoute.Move],
            });
            await namingQueue.add(async () => {
                const from = await readRequestedPath({
                    documentsDir,
                    rawPath: body.from,
                });
                const resolvedTo = await readRequestedPath({
                    documentsDir,
                    rawPath: body.to,
                });
                /** The new name already reaches the entry being renamed, so take the requested case. */
                const to =
                    resolvedTo === from ? join(dirname(from), basename(body.to)) : resolvedTo;
                assertNoReservedCharacter(to);
                const stats = await wrapFileErrors(from, () => lstat(join(documentsDir, from)));
                if (stats.isFile() && findFileExtension(from) !== findFileExtension(to)) {
                    throw new RequestError({
                        status: HttpStatus.BadRequest,
                        message: `'${to}' must keep the '${findFileExtension(from)}' extension.`,
                    });
                } else if (
                    stats.isDirectory() &&
                    resolvedTo !== from &&
                    isPathWithin({
                        path: to,
                        parent: from,
                    })
                ) {
                    throw new RequestError({
                        status: HttpStatus.BadRequest,
                        message: `'${from}' can't move inside itself.`,
                    });
                }
                await assertCanModifyPath({
                    path: from,
                    documentsDir,
                    userName,
                    userRole,
                    fileRecords,
                });
                assertNotOpen({
                    path: from,
                    editingSessions,
                    markdownSessions,
                });
                /** Before the move, while each link still resolves to its file. */
                await markdownSessions.flush();
                await markdownLinks.refresh(documentsDir);
                const linkedDocuments = await markdownLinks.findDocumentsAffectedByMove(from);
                const isCaseChange = resolvedTo === from && to !== from;
                if (stats.isFile() && !isCaseChange) {
                    await wrapFileErrors(to, async () => {
                        /** Unlike `rename`, `link` refuses to replace a document that has this name. */
                        await link(join(documentsDir, from), join(documentsDir, to));
                        await rm(join(documentsDir, from));
                    });
                } else {
                    const existing = await wrapInTry(() => lstat(join(documentsDir, to)), {
                        fallbackValue: undefined,
                    });
                    /**
                     * `rename` would replace what has this name. On a disk that ignores letter
                     * case, a new letter case finds the entry being renamed.
                     */
                    if (existing && !(isCaseChange && existing.ino === stats.ino)) {
                        throw new RequestError({
                            status: HttpStatus.Conflict,
                            message: `'${to}' already exists.`,
                        });
                    }
                    await wrapFileErrors(to, () => {
                        return rename(join(documentsDir, from), join(documentsDir, to));
                    });
                }
                await fileRecords.move({
                    from,
                    to,
                });
                forgetSessions({
                    path: from,
                    editingSessions,
                });
                await Promise.all(
                    (
                        await listMarkdownDocuments({
                            path: to,
                            filePath: join(documentsDir, to),
                            isDirectory: stats.isDirectory(),
                        })
                    ).map(async (name) => {
                        await markdownSessions.moveHistory({
                            from: `${from}${name.slice(to.length)}`,
                            to: name,
                        });
                    }),
                );
                await rewriteMovedLinks({
                    documentNames: linkedDocuments,
                    from,
                    to,
                    documentsDir,
                    markdownSessions,
                });
            });
            response.writeHead(HttpStatus.NoContent).end();
        },
    },
    /** Moves a document or folder into the data folder's `trash` folder, under the time it went. */
    [AppRoute.Trash]: {
        access: RouteAccess.Session,
        async handle({
            request,
            response,
            dataDir,
            documentsDir,
            editingSessions,
            markdownSessions,
            userName,
            userRole,
            fileRecords,
        }) {
            const body = await readJsonRequest({
                request,
                shape: postRequestShapes[AppRoute.Trash],
            });
            await namingQueue.add(async () => {
                const name = await readRequestedPath({
                    documentsDir,
                    rawPath: body.name,
                });
                const stats = await wrapFileErrors(name, () => lstat(join(documentsDir, name)));
                await assertCanModifyPath({
                    path: name,
                    documentsDir,
                    userName,
                    userRole,
                    fileRecords,
                });
                assertNotOpen({
                    path: name,
                    editingSessions,
                    markdownSessions,
                });
                const trashPath = join(
                    dataDir,
                    DataEntry.Trash,
                    getNowInIsoString().replaceAll(':', '-'),
                    name,
                );
                await mkdir(dirname(trashPath), {
                    recursive: true,
                });
                await rename(join(documentsDir, name), trashPath);
                await fileRecords.forget(name);
                forgetSessions({
                    path: name,
                    editingSessions,
                });
                await Promise.all(
                    (
                        await listMarkdownDocuments({
                            path: name,
                            filePath: trashPath,
                            isDirectory: stats.isDirectory(),
                        })
                    ).map((documentName) => markdownSessions.forgetHistory(documentName)),
                );
            });
            response.writeHead(HttpStatus.NoContent).end();
        },
    },
} as const satisfies Record<LibraryRoute, RouteDefinition>;
