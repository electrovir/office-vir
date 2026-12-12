import {assert, waitUntil} from '@augment-vir/assert';
import {convertByteSize, getObjectTypedEntries, HttpMethod, HttpStatus} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {once} from 'node:events';
import {mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {type IncomingMessage, request} from 'node:http';
import {join} from 'node:path';
import {DataEntry} from '../file-paths.js';
import {type libraryShape} from '../library-api.js';
import {AppRoute} from './app-route.js';
import {maxDocumentSize} from './document-formats.js';
import {
    buildRouteUrl,
    fetchText,
    logInAlice,
    type TestServer,
    withTestServer,
} from './test-server.mock.js';

async function postJson({
    testServer,
    headers,
    route,
    body,
}: Readonly<{
    testServer: TestServer;
    headers: Readonly<Record<string, string>>;
    route: AppRoute;
    body: unknown;
}>) {
    const response = await fetch(
        buildRouteUrl({
            testServer,
            route,
        }),
        {
            method: HttpMethod.Post,
            headers,
            body: JSON.stringify(body),
        },
    );
    return response.status;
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
            testServer.editingSessions.set('taxes/2026.xlsx', {
                key: 'key',
                hasEditor: true,
                userNames: [
                    'bob',
                    'alice',
                    'bob',
                ],
            });
            testServer.editingSessions.set('taxes/old/2020.pptx', {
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
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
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
            /** Sends only the start of a body of `contentLength` bytes. */
            function startUpload({
                name,
                contentLength,
            }: Readonly<{name: string; contentLength: number}>) {
                const upload = request(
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
                /** Dropping the connection below is reported as an error. */
                upload.on('error', () => {});
                upload.write('partial');
                return upload;
            }

            const tooLarge = startUpload({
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
                key: 'key',
                hasEditor: true,
                userNames: [],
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
                },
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
    it('serves the home page and its script', async () => {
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
                route: AppRoute.HomeScript,
            });

            assert.deepEquals(
                {
                    pageStatus: page.status,
                    pageLoadsScript: page.body.includes(AppRoute.HomeScript),
                    pageUser: page.body.includes('data-user="alice"'),
                    scriptStatus: script.status,
                    scriptDefinesHome: script.body.includes('office-vir-home'),
                },
                {
                    pageStatus: HttpStatus.Ok,
                    pageLoadsScript: true,
                    pageUser: true,
                    scriptStatus: HttpStatus.Ok,
                    scriptDefinesHome: true,
                },
            );
        });
    });
});
