import {assert, assertWrap, check, waitUntil} from '@augment-vir/assert';
import {
    convertByteSize,
    createArray,
    getObjectTypedEntries,
    HttpMethod,
    HttpStatus,
    wait,
} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdir, readdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {type IncomingMessage, request} from 'node:http';
import {join} from 'node:path';
import {buildDocumentPath} from '../document-path.js';
import {DataEntry} from '../file-paths.js';
import {type libraryShape} from '../library-api.js';
import {UserRole} from '../user-role.js';
import {toPathKey} from '../util/path-key.js';
import {AppRoute} from './app-route.js';
import {maxDocumentSize} from './document-formats.js';
import {
    buildFileRoute,
    buildRouteUrl,
    ensureFileId,
    fetchText,
    logInAlice,
    logInBob,
    postJson,
    type TestServer,
    withTestServer,
} from './test-server.mock.js';

async function postName({
    name,
    ...params
}: Readonly<Omit<Parameters<typeof postJson>[0], 'body'> & {name: string}>) {
    return await postJson({
        ...params,
        body: {
            name,
        },
    });
}

async function readLibrary({
    testServer,
    headers,
}: Readonly<{
    testServer: TestServer;
    headers: Readonly<Record<string, string>>;
}>) {
    const response = await fetch(
        buildRouteUrl({
            testServer,
            route: AppRoute.Library,
        }),
        {
            headers,
        },
    );
    const library: typeof libraryShape.runtimeType = await response.json();
    return {
        folders: library.folders.toSorted(),
        documents: library.documents
            .map(({name, userNames}) => {
                return {
                    name,
                    userNames,
                };
            })
            .toSorted((first, second) => first.name.localeCompare(second.name)),
    };
}

/** Uploads `contents` as the file `name`, giving the status it was answered with. */
async function upload({
    testServer,
    headers,
    name,
    contents,
}: Readonly<{
    testServer: TestServer;
    headers: Readonly<Record<string, string>>;
    name: string;
    contents: BodyInit;
}>) {
    return (
        await fetch(
            buildRouteUrl({
                testServer,
                route: AppRoute.Upload,
                search: {
                    name,
                },
            }),
            {
                method: HttpMethod.Post,
                headers,
                body: contents,
            },
        )
    ).status;
}

/** Sends only the start of a body of `contentLength` bytes. */
function startUpload({
    testServer,
    headers,
    name,
    contentLength,
}: Readonly<{
    testServer: TestServer;
    headers: Readonly<Record<string, string>>;
    name: string;
    contentLength: number;
}>) {
    const partialUpload = request(
        buildRouteUrl({
            testServer,
            route: AppRoute.Upload,
            search: {
                name,
            },
        }),
        {
            method: HttpMethod.Post,
            headers: {
                ...headers,
                'content-length': contentLength,
            },
        },
    );
    /** A test that drops the connection gets that reported as an error. */
    partialUpload.on('error', () => {});
    partialUpload.write('partial');
    return partialUpload;
}

/** Every file and folder in the documents folder, as sorted relative paths. */
async function listDocumentsDir(testServer: TestServer) {
    return (
        await readdir(testServer.documentsDir, {
            recursive: true,
        })
    ).toSorted();
}

describe('libraryRoutes', () => {
    it('lists folders and supported documents with who has them open', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'taxes', 'old'), {
                recursive: true,
            });
            await mkdir(join(testServer.documentsDir, '.hidden'));
            await Promise.all(
                [
                    'notes.md',
                    'notes.txt',
                    '.secret.docx',
                    'taxes/2026.xlsx',
                    'taxes/old/2020.pptx',
                    '.hidden/hidden.docx',
                ].map(async (name) => {
                    await writeFile(join(testServer.documentsDir, name), '');
                }),
            );
            testServer.editingSessions.set('TAXES/2026.xlsx', {
                fileId: 'id',
                key: 'key',
                hasEditor: true,
                userNames: [
                    'bob',
                    'alice',
                    'bob',
                ],
            });
            testServer.editingSessions.set('taxes/old/2020.pptx', {
                fileId: 'id',
                key: 'key',
                hasEditor: false,
                userNames: [],
            });
            const headers = await logInAlice(testServer);

            assert.deepEquals(
                await readLibrary({
                    testServer,
                    headers,
                }),
                {
                    folders: [
                        'taxes',
                        'taxes/old',
                    ],
                    documents: [
                        {
                            name: 'notes.md',
                            userNames: [],
                        },
                        {
                            name: 'taxes/2026.xlsx',
                            userNames: [
                                'bob',
                                'alice',
                            ],
                        },
                        {
                            name: 'taxes/old/2020.pptx',
                            userNames: [],
                        },
                    ],
                },
            );
        });
    });
    it('creates every document type and folders, refusing taken and unsupported names', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            function create(route: AppRoute, name: string) {
                return postJson({
                    testServer,
                    headers,
                    route,
                    body: {
                        name,
                    },
                });
            }

            const statuses = [
                await create(AppRoute.CreateFolder, 'taxes'),
                await create(AppRoute.CreateDocument, 'taxes/letter.docx'),
                await create(AppRoute.CreateDocument, 'budget.xlsx'),
                await create(AppRoute.CreateDocument, 'slides.pptx'),
                await create(AppRoute.CreateDocument, 'notes.md'),
                await create(AppRoute.CreateDocument, 'notes.md'),
                await create(AppRoute.CreateFolder, 'taxes'),
                await create(AppRoute.CreateDocument, 'notes.txt'),
                await create(AppRoute.CreateDocument, 'missing/notes.md'),
                await create(AppRoute.CreateFolder, '../outside'),
            ];

            assert.deepEquals(
                {
                    statuses,
                    files: await listDocumentsDir(testServer),
                    templateCopied:
                        (await readFile(join(testServer.documentsDir, 'budget.xlsx'))).length > 0,
                },
                {
                    statuses: [
                        HttpStatus.NoContent,
                        HttpStatus.Ok,
                        HttpStatus.Ok,
                        HttpStatus.Ok,
                        HttpStatus.Ok,
                        HttpStatus.Conflict,
                        HttpStatus.Conflict,
                        HttpStatus.BadRequest,
                        HttpStatus.NotFound,
                        HttpStatus.BadRequest,
                    ],
                    files: [
                        'budget.xlsx',
                        'notes.md',
                        'slides.pptx',
                        'taxes',
                        'taxes/letter.docx',
                    ],
                    templateCopied: true,
                },
            );
        });
    });
    it('refuses new names with a # or ?, but still renames a folder that has one', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'C#'));
            await writeFile(join(testServer.documentsDir, 'notes.md'), '');
            const headers = await logInAlice(testServer);
            const request = {
                testServer,
                headers,
            };

            const refusal = await fetch(
                buildRouteUrl({
                    testServer,
                    route: AppRoute.CreateDocument,
                }),
                {
                    method: HttpMethod.Post,
                    headers,
                    body: JSON.stringify({
                        name: 'why?.md',
                    }),
                },
            );
            const statuses = {
                createDocument: refusal.status,
                createFolder: await postName({
                    ...request,
                    route: AppRoute.CreateFolder,
                    name: 'F#',
                }),
                upload: await upload({
                    ...request,
                    name: 'C# notes.md',
                    contents: '',
                }),
                moveToReserved: await postJson({
                    ...request,
                    route: AppRoute.Move,
                    body: {
                        from: 'notes.md',
                        to: 'C#/notes.md',
                    },
                }),
                renameReserved: await postJson({
                    ...request,
                    route: AppRoute.Move,
                    body: {
                        from: 'C#',
                        to: 'C sharp',
                    },
                }),
            };

            assert.deepEquals(
                {
                    statuses,
                    message: await refusal.text(),
                    files: await listDocumentsDir(testServer),
                },
                {
                    statuses: {
                        createDocument: HttpStatus.BadRequest,
                        createFolder: HttpStatus.BadRequest,
                        upload: HttpStatus.BadRequest,
                        moveToReserved: HttpStatus.BadRequest,
                        renameReserved: HttpStatus.NoContent,
                    },
                    message: "'why?.md' can't be used because names can't contain # or ?.",
                    files: [
                        'C sharp',
                        'notes.md',
                    ],
                },
            );
        });
    });
    it('uploads a document without replacing one or leaving a partial file', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'taken.docx'), 'original');
            const headers = await logInAlice(testServer);

            const statuses = [
                await upload({
                    testServer,
                    headers,
                    name: 'new.docx',
                    contents: 'uploaded',
                }),
                await upload({
                    testServer,
                    headers,
                    name: 'taken.docx',
                    contents: 'replacement',
                }),
                await upload({
                    testServer,
                    headers,
                    name: 'notes.txt',
                    contents: 'unsupported',
                }),
            ];

            assert.deepEquals(
                {
                    statuses,
                    files: await listDocumentsDir(testServer),
                    uploaded: await readFile(join(testServer.documentsDir, 'new.docx'), 'utf8'),
                    taken: await readFile(join(testServer.documentsDir, 'taken.docx'), 'utf8'),
                },
                {
                    statuses: [
                        HttpStatus.NoContent,
                        HttpStatus.Conflict,
                        HttpStatus.BadRequest,
                    ],
                    files: [
                        'new.docx',
                        'taken.docx',
                    ],
                    uploaded: 'uploaded',
                    taken: 'original',
                },
            );
        });
    });
    it('refuses an upload that is too large and cleans up one that stops partway', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            const tooLarge = startUpload({
                testServer,
                headers,
                name: 'huge.docx',
                contentLength:
                    convertByteSize(maxDocumentSize, {
                        bytes: true,
                    }).bytes + 1,
            });
            const [tooLargeResponse] = (await once(tooLarge, 'response')) satisfies unknown[] as [
                IncomingMessage,
            ];
            tooLarge.destroy();

            const dropped = startUpload({
                testServer,
                headers,
                name: 'dropped.docx',
                contentLength: 1000,
            });
            await waitUntil(async () => (await readdir(testServer.documentsDir)).length === 1);
            dropped.destroy();
            await waitUntil(async () => !(await readdir(testServer.documentsDir)).length);

            assert.strictEquals(tooLargeResponse.statusCode, HttpStatus.PayloadTooLarge);
        });
    });
    it('stores an uploaded image only when it holds what its name says', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

            const statuses = [
                await upload({
                    testServer,
                    headers,
                    name: 'photo.PNG',
                    contents: png,
                }),
                await upload({
                    testServer,
                    headers,
                    name: 'page.png',
                    contents: '<html><script>alert(1)</script></html>',
                }),
                await upload({
                    testServer,
                    headers,
                    name: 'photo.svg',
                    contents: png,
                }),
            ];

            assert.deepEquals(
                {
                    statuses,
                    files: await listDocumentsDir(testServer),
                    listed: (
                        await readLibrary({
                            testServer,
                            headers,
                        })
                    ).documents,
                },
                {
                    statuses: [
                        HttpStatus.NoContent,
                        HttpStatus.UnsupportedMediaType,
                        HttpStatus.UnsupportedMediaType,
                    ],
                    files: [
                        'photo.PNG',
                    ],
                    listed: [
                        {
                            name: 'photo.PNG',
                            userNames: [],
                        },
                    ],
                },
            );
        });
    });
    it('downloads a document under its own file name', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'taxes'));
            await writeFile(join(testServer.documentsDir, 'taxes', 'my budget.xlsx'), 'cells');
            const headers = await logInAlice(testServer);

            const response = await fetch(
                buildRouteUrl({
                    testServer,
                    route: AppRoute.Download,
                    search: {
                        name: 'taxes/my budget.xlsx',
                    },
                }),
                {
                    headers,
                },
            );

            assert.deepEquals(
                {
                    status: response.status,
                    disposition: response.headers.get('content-disposition'),
                    body: await response.text(),
                },
                {
                    status: HttpStatus.Ok,
                    disposition: "attachment; filename*=UTF-8''my%20budget.xlsx",
                    body: 'cells',
                },
            );
        });
    });
    it('renames and moves documents and folders, refusing unsafe moves', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'taxes'));
            await mkdir(join(testServer.documentsDir, 'archive'));
            await Promise.all(
                [
                    'letter.docx',
                    'taken.docx',
                    'open.docx',
                    'taxes/2026.xlsx',
                ].map(async (name) => {
                    await writeFile(join(testServer.documentsDir, name), name);
                }),
            );
            testServer.editingSessions.set('open.docx', {
                fileId: 'id',
                key: 'key',
                hasEditor: true,
                userNames: [
                    'bob',
                ],
            });
            const headers = await logInAlice(testServer);
            function move({from, to}: Readonly<{from: string; to: string}>) {
                return postJson({
                    testServer,
                    headers,
                    route: AppRoute.Move,
                    body: {
                        from,
                        to,
                    },
                });
            }

            const statuses = [
                await move({
                    from: 'letter.docx',
                    to: 'letter.md',
                }),
                await move({
                    from: 'letter.docx',
                    to: 'taken.docx',
                }),
                await move({
                    from: 'open.docx',
                    to: 'closed.docx',
                }),
                await move({
                    from: 'taxes',
                    to: 'taxes/inner',
                }),
                await move({
                    from: 'missing.docx',
                    to: 'found.docx',
                }),
                await move({
                    from: 'letter.docx',
                    to: 'renamed.docx',
                }),
                await move({
                    from: 'renamed.docx',
                    to: 'taxes/renamed.docx',
                }),
                await move({
                    from: 'taxes',
                    to: 'archive/taxes',
                }),
                await move({
                    from: 'taken.docx',
                    to: 'Taken.docx',
                }),
                await move({
                    from: 'archive',
                    to: 'Archive',
                }),
            ];

            assert.deepEquals(
                {
                    statuses,
                    files: await listDocumentsDir(testServer),
                },
                {
                    statuses: [
                        HttpStatus.BadRequest,
                        HttpStatus.Conflict,
                        HttpStatus.Conflict,
                        HttpStatus.BadRequest,
                        HttpStatus.NotFound,
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
                    ],
                    files: [
                        'Archive',
                        'Archive/taxes',
                        'Archive/taxes/2026.xlsx',
                        'Archive/taxes/renamed.docx',
                        'Taken.docx',
                        'open.docx',
                    ],
                },
            );
        });
    });
    it('rewrites the image links that a move breaks, and no others', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'notes/pics'), {
                recursive: true,
            });
            const documents = {
                'notes/doc.md': '![](pics/a.png) ![](../logo.png) [index](../index.md)',
                'index.md': '![](notes/pics/a.png) ![](logo.png) [doc](notes/doc.md)',
                'untouched.md': '![](other.png)',
            };
            await Promise.all(
                getObjectTypedEntries({
                    ...documents,
                    'notes/pics/a.png': 'a',
                    'logo.png': 'logo',
                }).map(
                    async ([
                        name,
                        contents,
                    ]) => {
                        await writeFile(join(testServer.documentsDir, name), contents);
                    },
                ),
            );
            const headers = await logInAlice(testServer);
            async function moveAndRead({
                from,
                to,
                names,
            }: Readonly<{from: string; to: string; names: ReadonlyArray<string>}>) {
                return {
                    status: await postJson({
                        testServer,
                        headers,
                        route: AppRoute.Move,
                        body: {
                            from,
                            to,
                        },
                    }),
                    texts: await Promise.all(
                        names.map(async (name) => {
                            return await readFile(join(testServer.documentsDir, name), 'utf8');
                        }),
                    ),
                };
            }

            assert.deepEquals(
                [
                    await moveAndRead({
                        from: 'logo.png',
                        to: 'notes/pics/logo.png',
                        names: [
                            'notes/doc.md',
                            'index.md',
                            'untouched.md',
                        ],
                    }),
                    /** The index still knows the links that the first move rewrote. */
                    await moveAndRead({
                        from: 'notes/pics',
                        to: 'art',
                        names: [
                            'notes/doc.md',
                            'index.md',
                        ],
                    }),
                    await moveAndRead({
                        from: 'notes/doc.md',
                        to: 'doc.md',
                        names: [
                            'doc.md',
                            'index.md',
                        ],
                    }),
                ],
                [
                    {
                        status: HttpStatus.NoContent,
                        texts: [
                            '![](pics/a.png) ![](pics/logo.png) [index](../index.md)',
                            '![](notes/pics/a.png) ![](notes/pics/logo.png) [doc](notes/doc.md)',
                            documents['untouched.md'],
                        ],
                    },
                    {
                        status: HttpStatus.NoContent,
                        texts: [
                            '![](../art/a.png) ![](../art/logo.png) [index](../index.md)',
                            '![](art/a.png) ![](art/logo.png) [doc](notes/doc.md)',
                        ],
                    },
                    {
                        status: HttpStatus.NoContent,
                        texts: [
                            '![](art/a.png) ![](art/logo.png) [index](index.md)',
                            '![](art/a.png) ![](art/logo.png) [doc](doc.md)',
                        ],
                    },
                ],
            );
        });
    });
    it('treats every letter case of a name as the one file', async () => {
        await withTestServer(async (testServer) => {
            await logInAlice(testServer);
            const headers = await logInBob({
                testServer,
                userRole: UserRole.Restricted,
            });
            async function post(route: AppRoute, body: unknown) {
                return await postJson({
                    testServer,
                    headers,
                    route,
                    body,
                });
            }
            const created = [
                await postName({
                    testServer,
                    headers,
                    route: AppRoute.CreateFolder,
                    name: 'Taxes',
                }),
                await postName({
                    testServer,
                    headers,
                    route: AppRoute.CreateDocument,
                    name: 'TAXES/Notes.md',
                }),
            ];
            const fileId = await ensureFileId({
                testServer,
                name: 'Taxes/Notes.md',
            });
            const editPage = await fetchText({
                testServer,
                headers,
                route: await buildFileRoute({
                    testServer,
                    name: 'Taxes/Notes.md',
                }),
            });
            const taken = [
                await postName({
                    testServer,
                    headers,
                    route: AppRoute.CreateFolder,
                    name: 'taxes',
                }),
                await postName({
                    testServer,
                    headers,
                    route: AppRoute.CreateDocument,
                    name: 'taxes/notes.md',
                }),
                await upload({
                    testServer,
                    headers,
                    name: 'taxes/NOTES.md',
                    contents: 'replaced',
                }),
            ];
            await postName({
                testServer,
                headers,
                route: AppRoute.CreateDocument,
                name: 'other.md',
            });
            const movedOntoTaken = await post(AppRoute.Move, {
                from: 'other.md',
                to: 'taxes/notes.md',
            });
            const renamed = [
                await post(AppRoute.Move, {
                    from: 'TAXES/notes.md',
                    to: 'taxes/NOTES.md',
                }),
                await post(AppRoute.Move, {
                    from: 'TAXES',
                    to: 'taxes',
                }),
            ];
            const files = await listDocumentsDir(testServer);

            assert.deepEquals(
                {
                    created,
                    opensStoredName: editPage.body.includes('data-name="Taxes/Notes.md"'),
                    opensSameFile: editPage.body.includes(`data-file-id="${fileId}"`),
                    isReadOnly: editPage.body.includes('data-read-only'),
                    taken,
                    movedOntoTaken,
                    renamed,
                    files,
                    keepsId: (await testServer.fileRecords.findId('taxes/NOTES.md')) === fileId,
                    trash: await postName({
                        testServer,
                        headers,
                        route: AppRoute.Trash,
                        name: 'Taxes/notes.md',
                    }),
                },
                {
                    created: [
                        HttpStatus.NoContent,
                        HttpStatus.Ok,
                    ],
                    opensStoredName: true,
                    opensSameFile: true,
                    isReadOnly: false,
                    taken: [
                        HttpStatus.Conflict,
                        HttpStatus.Conflict,
                        HttpStatus.Conflict,
                    ],
                    movedOntoTaken: HttpStatus.Conflict,
                    renamed: [
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
                    ],
                    files: [
                        'other.md',
                        'taxes',
                        'taxes/NOTES.md',
                    ],
                    keepsId: true,
                    trash: HttpStatus.NoContent,
                },
            );
        });
    });
    it('keeps the id and creator of a file whose letter case changes outside of office-vir', async () => {
        await withTestServer(async (testServer) => {
            await logInAlice(testServer);
            const headers = await logInBob({
                testServer,
                userRole: UserRole.Restricted,
            });
            await postName({
                testServer,
                headers,
                route: AppRoute.CreateDocument,
                name: 'Notes.md',
            });
            const fileId = await ensureFileId({
                testServer,
                name: 'Notes.md',
            });
            await rename(
                join(testServer.documentsDir, 'Notes.md'),
                join(testServer.documentsDir, 'NOTES.md'),
            );
            const editPage = await fetchText({
                testServer,
                headers,
                route: await buildFileRoute({
                    testServer,
                    name: 'Notes.md',
                }),
            });

            assert.deepEquals(
                {
                    opensRenamedFile: editPage.body.includes('data-name="NOTES.md"'),
                    keepsId: editPage.body.includes(`data-file-id="${fileId}"`),
                    isReadOnly: editPage.body.includes('data-read-only'),
                },
                {
                    opensRenamedFile: true,
                    keepsId: true,
                    isReadOnly: false,
                },
            );
        });
    });
    it('refuses an upload when its name is taken in another letter case before it finishes', async () => {
        await withTestServer(async (testServer) => {
            const aliceHeaders = await logInAlice(testServer);
            const bobHeaders = await logInBob({
                testServer,
                userRole: UserRole.Restricted,
            });
            const bobUpload = startUpload({
                testServer,
                headers: bobHeaders,
                name: 'Report.docx',
                contentLength: 'partial'.length + 1,
            });
            await waitUntil(async () => (await readdir(testServer.documentsDir)).length === 1);
            await postName({
                testServer,
                headers: aliceHeaders,
                route: AppRoute.CreateDocument,
                name: 'report.docx',
            });
            bobUpload.end('.');
            const [bobResponse] = (await once(bobUpload, 'response')) satisfies unknown[] as [
                IncomingMessage,
            ];
            bobResponse.resume();

            assert.deepEquals(
                {
                    upload: bobResponse.statusCode,
                    files: await listDocumentsDir(testServer),
                    bobCreated: await testServer.fileRecords.listPathKeysOwnedBy('bob'),
                },
                {
                    upload: HttpStatus.Conflict,
                    files: ['report.docx'],
                    bobCreated: [],
                },
            );
        });
    });
    it('gives an upload to the first admin when its user is removed before it finishes', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            const bobUpload = startUpload({
                testServer,
                headers: await logInBob({
                    testServer,
                    userRole: UserRole.Restricted,
                }),
                name: 'report.docx',
                contentLength: 'partial'.length + 1,
            });
            await waitUntil(async () => (await readdir(testServer.documentsDir)).length === 1);
            await postJson({
                testServer,
                headers,
                route: AppRoute.RemoveUser,
                body: {
                    userName: 'bob',
                },
            });
            bobUpload.end('.');
            const [bobResponse] = (await once(bobUpload, 'response')) satisfies unknown[] as [
                IncomingMessage,
            ];
            bobResponse.resume();

            assert.deepEquals(
                {
                    alice: await testServer.fileRecords.listPathKeysOwnedBy('alice'),
                    bob: await testServer.fileRecords.listPathKeysOwnedBy('bob'),
                },
                {
                    alice: [toPathKey('report.docx')],
                    bob: [],
                },
            );
        });
    });
    it('gives a name to one of two users who create it at once in different letter cases', async () => {
        await withTestServer(async (testServer) => {
            const aliceHeaders = await logInAlice(testServer);
            const bobHeaders = await logInBob({
                testServer,
                userRole: UserRole.Restricted,
            });
            function create(name: string, headers: Parameters<typeof postName>[0]['headers']) {
                return postName({
                    testServer,
                    headers,
                    route: AppRoute.CreateDocument,
                    name,
                });
            }
            /** Several at once, since a single pair may happen not to overlap. */
            const statuses = await createArray(5, async (index) => {
                return (
                    await Promise.all([
                        create(`race${index}.md`, aliceHeaders),
                        create(`RACE${index}.md`, bobHeaders),
                    ])
                ).toSorted();
            });

            assert.deepEquals(
                {
                    statuses,
                    fileCount: (await listDocumentsDir(testServer)).length,
                },
                {
                    statuses: createArray(5, () => {
                        return [
                            HttpStatus.Ok,
                            HttpStatus.Conflict,
                        ];
                    }),
                    fileCount: 5,
                },
            );
        });
    });
    it('shows one of two files that differ only by letter case, without replacing the other', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            /** A disk that ignores letter case keeps only one of these. */
            await writeFile(join(testServer.documentsDir, 'Notes.md'), 'first');
            await writeFile(join(testServer.documentsDir, 'notes.md'), 'second');
            const filesBefore = await listDocumentsDir(testServer);
            const {documents} = await readLibrary({
                testServer,
                headers,
            });
            await postJson({
                testServer,
                headers,
                route: AppRoute.Move,
                body: {
                    from: 'Notes.md',
                    to: 'notes.md',
                },
            });

            assert.deepEquals(
                {
                    documents,
                    fileCount: (await listDocumentsDir(testServer)).length,
                },
                {
                    documents: [
                        {
                            name: 'Notes.md',
                            userNames: [],
                        },
                    ],
                    fileCount: filesBefore.length,
                },
            );
        });
    });
    it('rewrites a link that spells the moved image in another letter case', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'Pics'));
            await writeFile(join(testServer.documentsDir, 'Pics/Logo.png'), 'logo');
            await writeFile(join(testServer.documentsDir, 'doc.md'), '![](pics/logo.PNG)');

            assert.deepEquals(
                {
                    status: await postJson({
                        testServer,
                        headers: await logInAlice(testServer),
                        route: AppRoute.Move,
                        body: {
                            from: 'Pics/Logo.png',
                            to: 'logo.png',
                        },
                    }),
                    text: await readFile(join(testServer.documentsDir, 'doc.md'), 'utf8'),
                },
                {
                    status: HttpStatus.NoContent,
                    text: '![](logo.png)',
                },
            );
        });
    });
    it('moves trashed documents and folders into the trash folder', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'taxes'));
            await Promise.all(
                [
                    'letter.docx',
                    'open.md',
                    'taxes/2026.xlsx',
                ].map(async (name) => {
                    await writeFile(join(testServer.documentsDir, name), name);
                }),
            );
            testServer.editingSessions.set('open.md', {
                fileId: 'id',
                key: 'key',
                hasEditor: true,
                userNames: [],
            });
            await ensureFileId({
                testServer,
                name: 'taxes/2026.xlsx',
            });
            const headers = await logInAlice(testServer);
            function trash(name: string) {
                return postJson({
                    testServer,
                    headers,
                    route: AppRoute.Trash,
                    body: {
                        name,
                    },
                });
            }

            const statuses = [
                await trash('letter.docx'),
                await trash('taxes'),
                await trash('open.md'),
                await trash('missing.docx'),
            ];
            const trashDir = join(testServer.dataDir, DataEntry.Trash);

            assert.deepEquals(
                {
                    statuses,
                    files: await listDocumentsDir(testServer),
                    trashed: (
                        await readdir(trashDir, {
                            recursive: true,
                        })
                    )
                        .map((path) => path.split('/').slice(1).join('/'))
                        .filter(Boolean)
                        .toSorted(),
                    trashedFileId: await testServer.fileRecords.findId('taxes/2026.xlsx'),
                },
                {
                    statuses: [
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
                        HttpStatus.Conflict,
                        HttpStatus.NotFound,
                    ],
                    files: [
                        'open.md',
                    ],
                    trashed: [
                        'letter.docx',
                        'taxes',
                        'taxes/2026.xlsx',
                    ],
                    trashedFileId: undefined,
                },
            );
        });
    });
    it('lets a restricted user change only what they created', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'shared'));
            await writeFile(join(testServer.documentsDir, 'shared', 'old.docx'), '');
            const aliceHeaders = await logInAlice(testServer);
            const bobHeaders = await logInBob({
                testServer,
                userRole: UserRole.Restricted,
            });
            function moveAsBob({from, to}: Readonly<{from: string; to: string}>) {
                return postJson({
                    testServer,
                    headers: bobHeaders,
                    route: AppRoute.Move,
                    body: {
                        from,
                        to,
                    },
                });
            }
            function trashAsBob(name: string) {
                return postName({
                    testServer,
                    headers: bobHeaders,
                    route: AppRoute.Trash,
                    name,
                });
            }

            const created = [
                await postName({
                    testServer,
                    headers: aliceHeaders,
                    name: 'alice.md',
                    route: AppRoute.CreateDocument,
                }),
                await postName({
                    testServer,
                    headers: bobHeaders,
                    name: 'mine',
                    route: AppRoute.CreateFolder,
                }),
                await postName({
                    testServer,
                    headers: bobHeaders,
                    name: 'mine/bob.md',
                    route: AppRoute.CreateDocument,
                }),
                await upload({
                    testServer,
                    headers: bobHeaders,
                    name: 'shared/bob.docx',
                    contents: 'bob',
                }),
            ];
            const refused = [
                await moveAsBob({
                    from: 'alice.md',
                    to: 'taken.md',
                }),
                await trashAsBob('alice.md'),
                await trashAsBob('shared/old.docx'),
                await trashAsBob('shared'),
            ];
            const renamed = await moveAsBob({
                from: 'mine',
                to: 'renamed',
            });
            const aliceAddsToBobsFolder = await postName({
                testServer,
                headers: aliceHeaders,
                name: 'renamed/alice.md',
                route: AppRoute.CreateDocument,
            });
            const mixedFolder = await trashAsBob('renamed');
            const library: typeof libraryShape.runtimeType = await (
                await fetch(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.Library,
                    }),
                    {
                        headers: bobHeaders,
                    },
                )
            ).json();
            const ownFiles = [
                await trashAsBob('renamed/bob.md'),
                await trashAsBob('shared/bob.docx'),
            ];
            /** A new file at a trashed one's path is not its creator's. */
            await writeFile(join(testServer.documentsDir, 'shared', 'bob.docx'), '');

            assert.deepEquals(
                {
                    created,
                    refused,
                    renamed,
                    aliceAddsToBobsFolder,
                    mixedFolder,
                    readOnlyPaths: library.readOnlyPaths.toSorted(),
                    ownFiles,
                    reusedPath: await trashAsBob('shared/bob.docx'),
                },
                {
                    created: [
                        HttpStatus.Ok,
                        HttpStatus.NoContent,
                        HttpStatus.Ok,
                        HttpStatus.NoContent,
                    ],
                    refused: [
                        HttpStatus.Forbidden,
                        HttpStatus.Forbidden,
                        HttpStatus.Forbidden,
                        HttpStatus.Forbidden,
                    ],
                    renamed: HttpStatus.NoContent,
                    aliceAddsToBobsFolder: HttpStatus.Ok,
                    mixedFolder: HttpStatus.Forbidden,
                    readOnlyPaths: [
                        'alice.md',
                        'renamed',
                        'renamed/alice.md',
                        'shared',
                        'shared/old.docx',
                    ],
                    ownFiles: [
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
                    ],
                    reusedPath: HttpStatus.Forbidden,
                },
            );
        });
    });
    it('does not give a moved file to the creator of an older one at its new path', async () => {
        await withTestServer(async (testServer) => {
            const aliceHeaders = await logInAlice(testServer);
            const bobHeaders = await logInBob({
                testServer,
                userRole: UserRole.Restricted,
            });
            await postName({
                testServer,
                headers: bobHeaders,
                route: AppRoute.CreateDocument,
                name: 'plan.md',
            });
            /** Outside of office-vir, which leaves the record of its creator behind. */
            await rm(join(testServer.documentsDir, 'plan.md'));
            await writeFile(join(testServer.documentsDir, 'other.md'), '');

            assert.deepEquals(
                [
                    await postJson({
                        testServer,
                        headers: aliceHeaders,
                        route: AppRoute.Move,
                        body: {
                            from: 'other.md',
                            to: 'plan.md',
                        },
                    }),
                    await postName({
                        testServer,
                        headers: bobHeaders,
                        route: AppRoute.Trash,
                        name: 'plan.md',
                    }),
                ],
                [
                    HttpStatus.NoContent,
                    HttpStatus.Forbidden,
                ],
            );
        });
    });
    it('refuses changes without a session or as a GET', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);

            const statuses = [
                await postJson({
                    testServer,
                    headers: {},
                    route: AppRoute.CreateFolder,
                    body: {
                        name: 'taxes',
                    },
                }),
                (
                    await fetch(
                        buildRouteUrl({
                            testServer,
                            route: AppRoute.CreateFolder,
                        }),
                        {
                            headers,
                        },
                    )
                ).status,
                await postJson({
                    testServer,
                    headers,
                    route: AppRoute.CreateFolder,
                    body: {
                        path: 'taxes',
                    },
                }),
            ];

            assert.deepEquals(
                {
                    statuses,
                    files: await listDocumentsDir(testServer),
                },
                {
                    statuses: [
                        HttpStatus.Unauthorized,
                        HttpStatus.MethodNotAllowed,
                        HttpStatus.BadRequest,
                    ],
                    files: [],
                },
            );
        });
    });
    it('gives the details of each file, keeping when it was created through a save', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            await postName({
                testServer,
                headers,
                route: AppRoute.CreateFolder,
                name: 'drafts',
            });
            await upload({
                testServer,
                headers: await logInBob({
                    testServer,
                    userRole: UserRole.Normal,
                }),
                name: 'uploaded.md',
                contents: 'uploaded',
            });
            const addedPath = join(testServer.documentsDir, 'added.md');
            await writeFile(addedPath, 'added');
            async function fetchFiles() {
                const response = await fetch(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.Library,
                    }),
                    {
                        headers,
                    },
                );
                const {documents}: typeof libraryShape.runtimeType = await response.json();
                return documents.toSorted((first, second) => first.name.localeCompare(second.name));
            }
            const before = await fetchFiles();
            /** A save replaces the file, which gives it a new birth time. */
            const savedPath = join(testServer.documentsDir, 'saved.tmp');
            await wait({
                milliseconds: 20,
            });
            await writeFile(savedPath, 'added and saved');
            await rename(savedPath, addedPath);
            await postJson({
                testServer,
                headers,
                route: AppRoute.Move,
                body: {
                    from: 'added.md',
                    to: 'drafts/added.md',
                },
            });
            const after = await fetchFiles();

            assert.deepEquals(
                {
                    before: before.map(({name, size, ownerName}) => {
                        return {
                            name,
                            size,
                            ownerName,
                        };
                    }),
                    after: after.map(({name, size}) => {
                        return {
                            name,
                            size,
                        };
                    }),
                    alicePaths: await testServer.fileRecords.listPathKeysOwnedBy('alice'),
                    keepsIds: check.jsonEquals(
                        after.map(({id}) => id),
                        before.map(({id}) => id),
                    ),
                    keepsCreatedAt: check.jsonEquals(
                        after.map(({createdAt}) => createdAt),
                        before.map(({createdAt}) => createdAt),
                    ),
                    isModifiedLater:
                        assertWrap.isDefined(after[0]).modifiedAt >
                        assertWrap.isDefined(before[0]).modifiedAt,
                },
                {
                    before: [
                        {
                            name: 'added.md',
                            size: {
                                bytes: 5,
                            },
                            ownerName: 'alice',
                        },
                        {
                            name: 'uploaded.md',
                            size: {
                                bytes: 8,
                            },
                            ownerName: 'bob',
                        },
                    ],
                    after: [
                        {
                            name: 'drafts/added.md',
                            size: {
                                bytes: 15,
                            },
                        },
                        {
                            name: 'uploaded.md',
                            size: {
                                bytes: 8,
                            },
                        },
                    ],
                    alicePaths: [
                        'drafts',
                        'drafts/added.md',
                    ].map(toPathKey),
                    keepsIds: true,
                    keepsCreatedAt: true,
                    isModifiedLater: true,
                },
            );
        });
    });
    it('opens an image by its id, and no file for an id it does not know', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            await writeFile(join(testServer.documentsDir, 'logo.png'), 'image');

            assert.deepEquals(
                {
                    image: await fetchText({
                        testServer,
                        headers,
                        route: await buildFileRoute({
                            testServer,
                            name: 'logo.png',
                        }),
                    }),
                    unknown: (
                        await fetchText({
                            testServer,
                            headers,
                            route: buildDocumentPath(randomUUID()),
                        })
                    ).status,
                    routePattern: (
                        await fetchText({
                            testServer,
                            headers,
                            route: AppRoute.Document,
                        })
                    ).status,
                },
                {
                    image: {
                        status: HttpStatus.Ok,
                        contentType: 'image/png',
                        body: 'image',
                    },
                    unknown: HttpStatus.NotFound,
                    routePattern: HttpStatus.NotFound,
                },
            );
        });
    });
    it('serves the home page and the app script', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);

            const page = await fetchText({
                testServer,
                headers,
                route: AppRoute.List,
            });
            const script = await fetchText({
                testServer,
                headers,
                route: AppRoute.AppScript,
            });

            assert.deepEquals(
                {
                    pageStatus: page.status,
                    pageLoadsScript: page.body.includes(AppRoute.AppScript),
                    pageUser: page.body.includes('data-user="alice"'),
                    scriptStatus: script.status,
                    scriptDefinesApp: script.body.includes('office-vir-app'),
                },
                {
                    pageStatus: HttpStatus.Ok,
                    pageLoadsScript: true,
                    pageUser: true,
                    scriptStatus: HttpStatus.Ok,
                    scriptDefinesApp: true,
                },
            );
        });
    });
});
