// cspell:word ashx
import {assert, assertWrap} from '@augment-vir/assert';
import {
    awaitedBlockingMap,
    awaitedForEach,
    createArray,
    HttpMethod,
    HttpStatus,
    type PartialWithUndefined,
} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {PGlite} from '@electric-sql/pglite';
import {decodeJwt} from 'jose';
import {existsSync} from 'node:fs';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer, request, Server} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {Duplex} from 'node:stream';
import {isServingOfficeVir} from 'office-vir';
import {buildUrl, parseUrl} from 'url-vir';
import {UserRole} from '../user-role.js';
import {PathMap} from '../util/path-map.js';
import {AppRoute} from './app-route.js';
import {createAuthClient} from './auth.js';
import {createFileRecords} from './file-records.js';
import {createMarkdownLinkIndex} from './markdown-link-index.js';
import {installRequestRouting, routeRequest, stripVersionPrefix} from './request-router.js';
import {ensureSecrets} from './secrets.js';
import {
    buildCookieHeader,
    buildFileRoute,
    buildRouteUrl,
    ensureFileId,
    fetchText,
    logIn,
    logInAlice,
    logInBob,
    postJson,
    type TestServer,
    withTestServer,
} from './test-server.mock.js';
import {createUpdateClient} from './update-client.js';
import {saveUser} from './users.js';

async function fetchFile({
    testServer,
    name,
    signedName,
}: Readonly<{
    testServer: TestServer;
    name: string;
    /** The document DocService's token names, when it sends one. */
    signedName: string | undefined;
}>) {
    const route = {
        testServer,
        route: AppRoute.File,
    };
    return await fetch(
        buildRouteUrl({
            ...route,
            search: {
                name,
            },
        }),
        {
            headers: signedName
                ? {
                      authorization: `Bearer ${await testServer.signDocServiceToken({
                          url: buildRouteUrl({
                              ...route,
                              search: {
                                  name: signedName,
                              },
                          }),
                      })}`,
                  }
                : {},
        },
    );
}

type CallbackBody = {
    status: number;
} & PartialWithUndefined<{
    url: string;
    users: string[];
}>;

async function postCallback({
    testServer,
    name,
    fileId,
    body,
    signedBody,
}: Readonly<{
    testServer: TestServer;
    name: string;
    /** The id the document had when its editor opened. Defaults to the one it has now. */
    fileId?: string | undefined;
    body: Readonly<CallbackBody>;
    /** What DocService's token says the body is, when it sends one. */
    signedBody: Readonly<CallbackBody> | undefined;
}>) {
    return await fetch(
        buildRouteUrl({
            testServer,
            route: AppRoute.Callback,
            search: {
                name,
                fileId:
                    fileId ||
                    (await ensureFileId({
                        testServer,
                        name,
                    })),
            },
        }),
        {
            method: HttpMethod.Post,
            body: JSON.stringify(body),
            headers: signedBody
                ? {
                      authorization: `Bearer ${await testServer.signDocServiceToken(signedBody)}`,
                  }
                : {},
        },
    );
}

describe(routeRequest.name, () => {
    it('refuses a name that reaches outside the documents folder', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.dataDir, 'secret.docx'), 'outside');

            const response = await fetchFile({
                testServer,
                name: '../secret.docx',
                signedName: '../secret.docx',
            });

            assert.strictEquals(response.status, HttpStatus.BadRequest);
        });
    });
    it('streams the requested document when the token covers its name', async () => {
        await withTestServer(async (testServer) => {
            const name = 'draft copy.docx';
            await writeFile(join(testServer.documentsDir, name), 'signed contents');
            const response = await fetchFile({
                testServer,
                name,
                signedName: name,
            });
            assert.deepEquals(
                {
                    status: response.status,
                    body: await response.text(),
                },
                {
                    status: HttpStatus.Ok,
                    body: 'signed contents',
                },
            );
        });
    });
    it('keeps the original document when the saved copy cannot be downloaded', async () => {
        await withTestServer(async (testServer) => {
            const name = 'draft.docx';
            await writeFile(join(testServer.documentsDir, name), 'original');
            const body = {
                status: 2,
                url: buildRouteUrl({
                    testServer,
                    route: AppRoute.File,
                    search: {
                        name,
                    },
                }),
            };
            const response = await postCallback({
                testServer,
                name,
                body,
                signedBody: body,
            });
            assert.strictEquals(response.status, HttpStatus.InternalServerError);
            assert.strictEquals(
                await readFile(join(testServer.documentsDir, name), 'utf8'),
                'original',
            );
        });
    });
    it('refuses to load a file without a DocService token for it', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'doc.docx'), 'contents');
            await writeFile(join(testServer.documentsDir, 'other.docx'), 'contents');

            const statuses = [
                (
                    await fetchFile({
                        testServer,
                        name: 'doc.docx',
                        signedName: undefined,
                    })
                ).status,
                (
                    await fetchFile({
                        testServer,
                        name: 'doc.docx',
                        signedName: 'other.docx',
                    })
                ).status,
            ];

            assert.deepEquals(statuses, [
                HttpStatus.Unauthorized,
                HttpStatus.InternalServerError,
            ]);
        });
    });
    it('saves the document the signed copy of a save callback links to', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'doc.docx'), 'old');
            await logInAlice(testServer);

            const response = await postCallback({
                testServer,
                name: 'doc.docx',
                body: {
                    status: 2,
                    url: buildRouteUrl({
                        testServer,
                        route: '/cache/files/data/unsigned.docx',
                    }),
                },
                signedBody: {
                    status: 2,
                    url: buildRouteUrl({
                        testServer,
                        route: '/cache/files/data/saved.docx',
                    }),
                    users: [
                        'alice',
                    ],
                },
            });

            assert.deepEquals(await response.json(), {
                error: 0,
            });
            assert.strictEquals(
                await readFile(join(testServer.documentsDir, 'doc.docx'), 'utf8'),
                'forwarded /cache/files/data/saved.docx',
            );
        });
    });
    it('ignores a callback that is not signed or not a save', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'doc.docx'), 'old');
            const url = buildRouteUrl({
                testServer,
                route: '/cache/files/data/saved.docx',
            });

            const unknownStatus = {
                status: 999,
                url,
            };
            const statuses = [
                (
                    await postCallback({
                        testServer,
                        name: 'doc.docx',
                        body: unknownStatus,
                        signedBody: unknownStatus,
                    })
                ).status,
                (
                    await postCallback({
                        testServer,
                        name: 'doc.docx',
                        body: {
                            status: 2,
                            url,
                        },
                        signedBody: undefined,
                    })
                ).status,
                (
                    await postCallback({
                        testServer,
                        name: 'doc.docx',
                        body: {
                            status: 4,
                            url,
                        },
                        signedBody: {
                            status: 4,
                            url,
                        },
                    })
                ).status,
            ];

            assert.deepEquals(statuses, [
                HttpStatus.Ok,
                HttpStatus.Unauthorized,
                HttpStatus.Ok,
            ]);
            assert.strictEquals(
                await readFile(join(testServer.documentsDir, 'doc.docx'), 'utf8'),
                'old',
            );
        });
    });
    it('downloads a save linked on another origin from this server', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'doc.docx'), 'old');

            await logInAlice(testServer);
            await postCallback({
                testServer,
                name: 'doc.docx',
                body: {
                    status: 2,
                    url: 'https://example.com/cache/files/data/saved.docx',
                },
                signedBody: {
                    status: 2,
                    url: 'https://example.com/cache/files/data/saved.docx',
                    users: [
                        'alice',
                    ],
                },
            });

            assert.strictEquals(
                await readFile(join(testServer.documentsDir, 'doc.docx'), 'utf8'),
                'forwarded /cache/files/data/saved.docx',
            );
        });
    });
    it('sends a browser without a session to the login page', async () => {
        await withTestServer(async (testServer) => {
            const route = await buildFileRoute({
                testServer,
                name: 'doc.docx',
            });
            const response = await fetch(
                buildRouteUrl({
                    testServer,
                    route,
                }),
                {
                    redirect: 'manual',
                    headers: {
                        accept: 'text/html',
                    },
                },
            );

            assert.deepEquals(
                {
                    status: response.status,
                    location: response.headers.get('location'),
                },
                {
                    status: HttpStatus.Found,
                    location: `/login?next=${encodeURIComponent(route)}`,
                },
            );
        });
    });
    it('refuses what a page on another origin sends, even with a valid session', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            const listUrl = buildRouteUrl({
                testServer,
                route: AppRoute.List,
            });

            const statuses = await awaitedBlockingMap(
                [
                    'http://other.example',
                    testServer.origin,
                ],
                async (origin) => {
                    return (
                        await fetch(listUrl, {
                            headers: {
                                ...headers,
                                origin,
                            },
                        })
                    ).status;
                },
            );

            assert.deepEquals(statuses, [
                HttpStatus.Forbidden,
                HttpStatus.Ok,
            ]);
        });
    });
    it("answers the launcher's check for whether office-vir is serving", async () => {
        await withTestServer(async (testServer) => {
            assert.isTrue(await isServingOfficeVir(Number(parseUrl(testServer.origin).port)));
        });
    });
    it('sends the root address to the documents list', async () => {
        await withTestServer(async (testServer) => {
            const response = await fetch(
                buildRouteUrl({
                    testServer,
                    route: AppRoute.Root,
                }),
                {
                    redirect: 'manual',
                },
            );

            assert.deepEquals(
                {
                    status: response.status,
                    location: response.headers.get('location'),
                },
                {
                    status: HttpStatus.Found,
                    location: AppRoute.List,
                },
            );
        });
    });
    it("redirects a route's path with a trailing slash to the route", async () => {
        await withTestServer(async (testServer) => {
            const response = await fetch(
                buildRouteUrl({
                    testServer,
                    route: `${AppRoute.List}/`,
                    search: {
                        folder: 'drafts',
                    },
                }),
                {
                    redirect: 'manual',
                },
            );

            assert.deepEquals(
                {
                    status: response.status,
                    location: response.headers.get('location'),
                },
                {
                    status: HttpStatus.TemporaryRedirect,
                    location: `${AppRoute.List}?folder=drafts`,
                },
            );
        });
    });
    it('keeps DocService administration private even with a valid session', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            const statuses = await Promise.all(
                [
                    {
                        route: '/internal/cluster/inactive',
                        method: HttpMethod.Put,
                    },
                    {
                        route: '/9.3.8-abc/Internal/cluster/pre-stop',
                        method: HttpMethod.Delete,
                    },
                    {
                        route: '/internal/connections/edit',
                        method: HttpMethod.Get,
                    },
                ].map(async ({route, method}) => {
                    const response = await fetch(
                        buildRouteUrl({
                            testServer,
                            route,
                        }),
                        {
                            headers,
                            method,
                        },
                    );
                    return response.status;
                }),
            );
            assert.deepEquals(statuses, [
                HttpStatus.NotFound,
                HttpStatus.NotFound,
                HttpStatus.NotFound,
            ]);
        });
    });
    it('forwards only signed links and logged in requests to DocService', async () => {
        await withTestServer(async (testServer) => {
            const {cookie} = await logInAlice(testServer);

            const responses = await Promise.all(
                [
                    {
                        route: '/9.3.8-abc/coauthoring/CommandService.ashx',
                        cookie: '',
                    },
                    {
                        route: '/9.3.8-abc/coauthoring/CommandService.ashx',
                        cookie,
                    },
                    {
                        route: '/cache/files/data/doc.docx',
                        cookie: '',
                    },
                ].map(async ({route, cookie}) => {
                    const response = await fetch(
                        buildRouteUrl({
                            testServer,
                            route,
                        }),
                        {
                            headers: {
                                cookie,
                            },
                        },
                    );
                    return `${response.status} ${await response.text()}`;
                }),
            );

            assert.deepEquals(responses, [
                `${HttpStatus.Unauthorized} `,
                `${HttpStatus.Ok} forwarded /coauthoring/CommandService.ashx`,
                `${HttpStatus.Ok} forwarded /cache/files/data/doc.docx`,
            ]);
        });
    });
    it('logs in only with the right name and password', async () => {
        await withTestServer(async (testServer) => {
            await saveUser({
                dataDir: testServer.dataDir,
                userName: 'alice',
                password: 'correct password',
            });

            const responses = await Promise.all(
                [
                    {
                        userName: 'alice',
                        password: 'wrong password',
                    },
                    {
                        userName: 'alice',
                        password: '',
                    },
                    {
                        userName: 'bob',
                        password: 'correct password',
                    },
                    {
                        userName: 'alice',
                        password: 'correct password',
                    },
                ].map(async ({userName, password}) => {
                    const response = await logIn({
                        testServer,
                        userName,
                        password,
                    });
                    return {
                        status: response.status,
                        cookieCount: response.headers.getSetCookie().length,
                    };
                }),
            );

            assert.deepEquals(responses, [
                {
                    status: HttpStatus.Unauthorized,
                    cookieCount: 0,
                },
                {
                    status: HttpStatus.Unauthorized,
                    cookieCount: 0,
                },
                {
                    status: HttpStatus.Unauthorized,
                    cookieCount: 0,
                },
                {
                    status: HttpStatus.SeeOther,
                    cookieCount: 2,
                },
            ]);
        });
    });
    it('redirects after logging in only to a path on this server', async () => {
        await withTestServer(async (testServer) => {
            await saveUser({
                dataDir: testServer.dataDir,
                userName: 'alice',
                password: 'correct password',
            });

            const locations = await Promise.all(
                [
                    '//example.com/',
                    '/\t/example.com',
                    '/\\example.com',
                    '/.//example.com',
                    'http://example.com/',
                    '/documents?folder=taxes',
                ].map(async (next) => {
                    const response = await logIn({
                        testServer,
                        password: 'correct password',
                        next,
                    });
                    return response.headers.get('location');
                }),
            );

            assert.deepEquals(locations, [
                AppRoute.List,
                AppRoute.List,
                AppRoute.List,
                AppRoute.List,
                AppRoute.List,
                '/documents?folder=taxes',
            ]);
        });
    });
    it('refuses a name after repeated attempts like a wrong password, until it logs in', async () => {
        await withTestServer(async (testServer) => {
            await saveUser({
                dataDir: testServer.dataDir,
                userName: 'alice',
                password: 'correct password',
            });

            const statuses = await awaitedBlockingMap(
                [
                    ...createArray(9, () => 'wrong password'),
                    'correct password',
                    ...createArray(10, () => 'wrong password'),
                    'correct password',
                ],
                async (password) => {
                    return (
                        await logIn({
                            testServer,
                            password,
                        })
                    ).status;
                },
            );

            assert.deepEquals(statuses, [
                ...createArray(9, () => HttpStatus.Unauthorized),
                HttpStatus.SeeOther,
                ...createArray(11, () => HttpStatus.Unauthorized),
            ]);
        });
    });
    it('ends sessions when their user changes password or is removed', async () => {
        await withTestServer(async (testServer) => {
            await saveUser({
                dataDir: testServer.dataDir,
                userName: 'alice',
                password: 'first password',
            });
            async function startSession(password: string) {
                return buildCookieHeader(
                    await logIn({
                        testServer,
                        password,
                    }),
                );
            }
            async function fetchList(cookie: string) {
                return (
                    await fetch(
                        buildRouteUrl({
                            testServer,
                            route: AppRoute.List,
                        }),
                        {
                            headers: {
                                cookie,
                            },
                        },
                    )
                ).status;
            }

            const firstSession = await startSession('first password');
            const firstSessionBeforeChange = await fetchList(firstSession);
            await saveUser({
                dataDir: testServer.dataDir,
                userName: 'alice',
                password: 'second password',
            });
            const firstSessionAfterChange = await fetchList(firstSession);
            const secondSession = await startSession('second password');
            const secondSessionBeforeRemoval = await fetchList(secondSession);
            await writeFile(join(testServer.dataDir, 'users.json'), '{}');

            assert.deepEquals(
                {
                    firstSessionBeforeChange,
                    firstSessionAfterChange,
                    secondSessionBeforeRemoval,
                    secondSessionAfterRemoval: await fetchList(secondSession),
                },
                {
                    firstSessionBeforeChange: HttpStatus.Ok,
                    firstSessionAfterChange: HttpStatus.Unauthorized,
                    secondSessionBeforeRemoval: HttpStatus.Ok,
                    secondSessionAfterRemoval: HttpStatus.Unauthorized,
                },
            );
        });
    });
    it('refuses a login body larger than any login form', async () => {
        await withTestServer(async (testServer) => {
            const response = await logIn({
                testServer,
                password: 'x'.repeat(100_000),
            });

            assert.strictEquals(response.status, HttpStatus.PayloadTooLarge);
        });
    });
    it('logs out only on a POST', async () => {
        await withTestServer(async (testServer) => {
            const responses = await Promise.all(
                [
                    HttpMethod.Get,
                    HttpMethod.Post,
                ].map(async (method) => {
                    const response = await fetch(
                        buildRouteUrl({
                            testServer,
                            route: AppRoute.Logout,
                        }),
                        {
                            method,
                            redirect: 'manual',
                        },
                    );
                    return {
                        status: response.status,
                        location: response.headers.get('location'),
                        clearedCookieCount: response.headers
                            .getSetCookie()
                            .filter((setCookie) => setCookie.includes('MAX-AGE=0')).length,
                    };
                }),
            );

            assert.deepEquals(responses, [
                {
                    status: HttpStatus.MethodNotAllowed,
                    location: null,
                    clearedCookieCount: 0,
                },
                {
                    status: HttpStatus.SeeOther,
                    location: AppRoute.Login,
                    clearedCookieCount: 2,
                },
            ]);
        });
    });
    it('keeps one editor key per document until its editing session ends, and counts it open only once an editor joins', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'doc.docx'), '');
            const {cookie} = await logInAlice(testServer);
            async function openEditor() {
                const html = await (
                    await fetch(
                        buildRouteUrl({
                            testServer,
                            route: await buildFileRoute({
                                testServer,
                                name: 'doc.docx',
                            }),
                        }),
                        {
                            headers: {
                                cookie,
                            },
                        },
                    )
                ).text();
                return assertWrap.isDefined(/&#34;key&#34;:&#34;([^&]+)&#34;/.exec(html)?.[1]);
            }
            async function sendStatus(status: number) {
                await postCallback({
                    testServer,
                    name: 'doc.docx',
                    body: {
                        status,
                    },
                    signedBody: {
                        status,
                    },
                });
            }

            function hasEditor() {
                return testServer.editingSessions.get('doc.docx')?.hasEditor;
            }

            const firstKey = await openEditor();
            const keyWhileOpen = await openEditor();
            const hasEditorBeforeJoining = hasEditor();
            await sendStatus(1);
            const keyAfterEditing = await openEditor();
            const hasEditorAfterJoining = hasEditor();
            await sendStatus(4);
            const keyAfterClose = await openEditor();

            assert.deepEquals(
                {
                    keyWhileOpen,
                    keyAfterEditing,
                    isKeyAfterCloseNew: keyAfterClose !== firstKey,
                    hasEditorBeforeJoining,
                    hasEditorAfterJoining,
                    hasEditorAfterReopening: hasEditor(),
                },
                {
                    keyWhileOpen: firstKey,
                    keyAfterEditing: firstKey,
                    isKeyAfterCloseNew: true,
                    hasEditorBeforeJoining: false,
                    hasEditorAfterJoining: true,
                    hasEditorAfterReopening: false,
                },
            );
        });
    });
    it('saves only for an editor whose file still exists and that a user who may change it edited', async () => {
        await withTestServer(async (testServer) => {
            const aliceHeaders = await logInAlice(testServer);
            const bobHeaders = await logInBob({
                testServer,
                userRole: UserRole.Restricted,
            });
            const filePath = join(testServer.documentsDir, 'plan.docx');
            async function postLibrary(route: AppRoute, headers: Readonly<Record<string, string>>) {
                return await postJson({
                    testServer,
                    headers,
                    route,
                    body: {
                        name: 'plan.docx',
                    },
                });
            }
            async function postSave(users: string[], fileId: string) {
                const body = {
                    status: 2,
                    url: buildRouteUrl({
                        testServer,
                        route: '/cache/files/data/saved.docx',
                    }),
                    users,
                };
                const response = await postCallback({
                    testServer,
                    name: 'plan.docx',
                    fileId,
                    body,
                    signedBody: body,
                });
                return response.status;
            }
            async function save(users: string[], fileId: string) {
                await writeFile(filePath, 'before');
                return {
                    status: await postSave(users, fileId),
                    isSaved: (await readFile(filePath, 'utf8')) !== 'before',
                };
            }

            await postLibrary(AppRoute.CreateDocument, bobHeaders);
            const bobFileId = await ensureFileId({
                testServer,
                name: 'plan.docx',
            });
            const ownSave = await save(['bob'], bobFileId);
            assert.strictEquals(
                await postLibrary(AppRoute.Trash, bobHeaders),
                HttpStatus.NoContent,
            );
            const trashedSave = await postSave(['bob'], bobFileId);
            const isTrashedFileBack = existsSync(filePath);
            await postLibrary(AppRoute.CreateDocument, aliceHeaders);
            const aliceFileId = await ensureFileId({
                testServer,
                name: 'plan.docx',
            });

            assert.deepEquals(
                {
                    ownSave,
                    trashedSave,
                    isTrashedFileBack,
                    replacedFile: await save(['bob'], bobFileId),
                    replacedFileByAdmin: await save(['alice'], bobFileId),
                    notAllowed: await save(['bob'], aliceFileId),
                    noEditor: await save([], aliceFileId),
                    besideAllowedEditor: await save(
                        [
                            'bob',
                            'alice',
                        ],
                        aliceFileId,
                    ),
                    trash: await postLibrary(AppRoute.Trash, bobHeaders),
                },
                {
                    ownSave: {
                        status: HttpStatus.Ok,
                        isSaved: true,
                    },
                    trashedSave: HttpStatus.Conflict,
                    isTrashedFileBack: false,
                    replacedFile: {
                        status: HttpStatus.Conflict,
                        isSaved: false,
                    },
                    replacedFileByAdmin: {
                        status: HttpStatus.Conflict,
                        isSaved: false,
                    },
                    notAllowed: {
                        status: HttpStatus.Forbidden,
                        isSaved: false,
                    },
                    noEditor: {
                        status: HttpStatus.Forbidden,
                        isSaved: false,
                    },
                    besideAllowedEditor: {
                        status: HttpStatus.Ok,
                        isSaved: true,
                    },
                    trash: HttpStatus.Forbidden,
                },
            );
        });
    });
    it('keeps the editing session through a force save and lists the editors a callback names', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'doc.docx'), 'old');
            await fetch(
                buildRouteUrl({
                    testServer,
                    route: await buildFileRoute({
                        testServer,
                        name: 'doc.docx',
                    }),
                }),
                {
                    headers: await logInAlice(testServer),
                },
            );
            const key = testServer.editingSessions.get('doc.docx')?.key;
            const editing = {
                status: 1,
                users: [
                    'alice',
                    'bob',
                ],
            };
            const forceSaved = {
                status: 6,
                url: buildRouteUrl({
                    testServer,
                    route: '/cache/files/data/saved.docx',
                }),
            };
            await awaitedForEach(
                [
                    editing,
                    forceSaved,
                ],
                async (body) => {
                    await postCallback({
                        testServer,
                        name: 'doc.docx',
                        body,
                        signedBody: body,
                    });
                },
            );

            assert.deepEquals(
                {
                    session: testServer.editingSessions.get('doc.docx'),
                    file: await readFile(join(testServer.documentsDir, 'doc.docx'), 'utf8'),
                },
                {
                    session: {
                        fileId: await ensureFileId({
                            testServer,
                            name: 'doc.docx',
                        }),
                        key: assertWrap.isDefined(key),
                        hasEditor: true,
                        userNames: editing.users,
                    },
                    file: 'forwarded /cache/files/data/saved.docx',
                },
            );
        });
    });
    it('refuses a file that is not a supported document', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'notes.txt'), 'contents');

            const response = await fetchFile({
                testServer,
                name: 'notes.txt',
                signedName: 'notes.txt',
            });

            assert.strictEquals(response.status, HttpStatus.BadRequest);
        });
    });
    it('opens only supported documents, markdown ones in the markdown editor', async () => {
        await withTestServer(async (testServer) => {
            await Promise.all(
                [
                    'notes.md',
                    'letter.docx',
                    'notes.txt',
                ].map(async (name) => {
                    await writeFile(join(testServer.documentsDir, name), '');
                }),
            );
            const headers = await logInAlice(testServer);
            async function fetchEditPage(name: string) {
                return await fetchText({
                    testServer,
                    headers,
                    route: await buildFileRoute({
                        testServer,
                        name,
                    }),
                });
            }

            const markdownPage = await fetchEditPage('notes.md');
            const documentPage = await fetchEditPage('letter.docx');
            const unsupportedPage = await fetchEditPage('notes.txt');
            const missingPage = await fetchEditPage('missing.docx');
            const script = await fetchText({
                testServer,
                headers,
                route: AppRoute.MarkdownScript,
            });
            const euroOfficeScript = await fetchText({
                testServer,
                headers,
                route: AppRoute.EuroOfficeScript,
            });

            assert.deepEquals(
                {
                    markdownEditor: markdownPage.body.includes(AppRoute.MarkdownScript),
                    markdownUser: markdownPage.body.includes('data-user="alice"'),
                    markdownUsesEuroOffice: markdownPage.body.includes(AppRoute.EuroOfficeScript),
                    docxUsesEuroOffice: documentPage.body.includes(AppRoute.EuroOfficeScript),
                    unsupportedStatus: unsupportedPage.status,
                    missingStatus: missingPage.status,
                    scriptStatus: script.status,
                    scriptType: script.contentType,
                    scriptHasEditor: script.body.includes('cm-editor'),
                    euroOfficeScriptPicksImages:
                        euroOfficeScript.body.includes('onRequestInsertImage'),
                },
                {
                    markdownEditor: true,
                    markdownUser: true,
                    markdownUsesEuroOffice: false,
                    docxUsesEuroOffice: true,
                    unsupportedStatus: HttpStatus.BadRequest,
                    missingStatus: HttpStatus.NotFound,
                    scriptStatus: HttpStatus.Ok,
                    scriptType: 'text/javascript; charset=utf-8',
                    scriptHasEditor: true,
                    euroOfficeScriptPicksImages: true,
                },
            );
        });
    });
    it('opens documents for viewing only when their user may not change them', async () => {
        await withTestServer(async (testServer) => {
            await Promise.all(
                [
                    'notes.md',
                    'letter.docx',
                ].map(async (name) => {
                    await writeFile(join(testServer.documentsDir, name), '');
                }),
            );
            const aliceHeaders = await logInAlice(testServer);
            const bobHeaders = await logInBob({
                testServer,
                userRole: UserRole.Restricted,
            });
            async function readEditorAccess(headers: Readonly<Record<string, string>>) {
                const [
                    markdownPage,
                    documentPage,
                ] = await awaitedBlockingMap(
                    [
                        'notes.md',
                        'letter.docx',
                    ],
                    async (name) => {
                        return (
                            await fetchText({
                                testServer,
                                headers,
                                route: await buildFileRoute({
                                    testServer,
                                    name,
                                }),
                            })
                        ).body;
                    },
                );
                /** DocService only trusts the signed copy of the config. */
                const {document, editorConfig} = decodeJwt<{
                    document: {permissions: Record<string, boolean>};
                    editorConfig: {mode: string};
                }>(
                    assertWrap.isDefined(
                        /&#34;token&#34;:&#34;([^&]+)&#34;\}/.exec(documentPage || '')?.[1],
                    ),
                );
                return {
                    markdown: !!markdownPage?.includes('data-read-only'),
                    mode: editorConfig.mode,
                    permissions: document.permissions,
                    hasEditingSession: testServer.editingSessions.has('letter.docx'),
                };
            }

            assert.deepEquals(
                {
                    bob: await readEditorAccess(bobHeaders),
                    alice: await readEditorAccess(aliceHeaders),
                },
                {
                    bob: {
                        markdown: true,
                        mode: 'view',
                        permissions: {
                            edit: false,
                            review: false,
                            comment: false,
                            fillForms: false,
                        },
                        hasEditingSession: false,
                    },
                    alice: {
                        markdown: false,
                        mode: 'edit',
                        permissions: {
                            edit: true,
                            review: true,
                            comment: true,
                            fillForms: true,
                        },
                        hasEditingSession: true,
                    },
                },
            );
        });
    });
    it('escapes the document name in the editor page', async () => {
        await withTestServer(async (testServer) => {
            const name = '<b>.docx';
            await writeFile(join(testServer.documentsDir, name), '');
            const {cookie} = await logInAlice(testServer);

            const html = await (
                await fetch(
                    buildRouteUrl({
                        testServer,
                        route: await buildFileRoute({
                            testServer,
                            name,
                        }),
                    }),
                    {
                        headers: {
                            cookie,
                        },
                    },
                )
            ).text();

            assert.deepEquals(
                {
                    hasRawName: html.includes('<b>'),
                    hasToken: html.includes('&#34;token&#34;:&#34;'),
                },
                {
                    hasRawName: false,
                    hasToken: true,
                },
            );
        });
    });
});

describe(stripVersionPrefix.name, () => {
    it('strips only the cache-busting version prefix', () => {
        const urls = [
            '/9.3.8-a1b2/web-apps/apps/api/documents/api.js',
            '/9.3.8.0/sdkjs/word/sdk-all.js',
            '/documents/9.3.8-a1b2/',
        ].map((url) => {
            const request = {
                url,
            };
            stripVersionPrefix(request);
            return request.url;
        });

        assert.deepEquals(urls, [
            '/web-apps/apps/api/documents/api.js',
            '/sdkjs/word/sdk-all.js',
            '/documents/9.3.8-a1b2/',
        ]);
    });
});

/** The status a WebSocket upgrade request to `url` gets. */
async function requestUpgrade({
    url,
    cookie,
    origin,
}: Readonly<{url: string; cookie: string; origin?: string | undefined}>) {
    return await new Promise<number | undefined>((resolve, reject) => {
        const upgradeRequest = request(url, {
            headers: {
                connection: 'Upgrade',
                upgrade: 'websocket',
                cookie,
                ...(origin
                    ? {
                          origin,
                      }
                    : {}),
            },
        });
        upgradeRequest.on('upgrade', (response, socket) => {
            socket.destroy();
            resolve(response.statusCode);
        });
        upgradeRequest.on('response', (response) => {
            response.resume();
            resolve(response.statusCode);
        });
        upgradeRequest.on('error', reject);
        upgradeRequest.end();
    });
}

describe(installRequestRouting.name, () => {
    it('routes requests and WebSocket upgrades on servers created anywhere in the process', async () => {
        // eslint-disable-next-line @typescript-eslint/unbound-method -- Only reassigned to `Server.prototype.emit` to restore it.
        const originalEmit = Server.prototype.emit;
        const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-routing-'));
        /** Stands in for DocService, which creates its own server. */
        const server = createServer((serverRequest, response) => {
            response.end(`DocService ${serverRequest.url}`);
        });
        server.on('upgrade', (_upgradeRequest, socket: Readonly<Duplex>) => {
            socket.end(
                'HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n',
            );
        });
        try {
            await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
            const origin = buildUrl('http://127.0.0.1', {
                port: assertWrap.isNotString(assertWrap.isDefined(server.address())).port,
            }).origin;
            installRequestRouting({
                dataDir,
                documentsDir: dataDir,
                internalOrigin: origin,
                authClient: await createAuthClient({
                    secrets: await ensureSecrets(dataDir),
                    dataDir,
                }),
                editingSessions: new PathMap(),
                markdownLinks: await createMarkdownLinkIndex(new PGlite()),
                fileRecords: await createFileRecords(new PGlite()),
                updateClient: createUpdateClient(() => {}),
                secureContext: undefined,
            });
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'correct password',
            });
            const cookie = buildCookieHeader(
                await fetch(
                    buildUrl(origin, {
                        pathname: AppRoute.Login,
                    }).href,
                    {
                        method: HttpMethod.Post,
                        redirect: 'manual',
                        body: new URLSearchParams({
                            name: 'alice',
                            password: 'correct password',
                        }),
                    },
                ),
            );
            const docServiceUrl = buildUrl(origin, {
                pathname: '/9.3.8-abc/doc/1/c/websocket',
            }).href;

            const results = await Promise.all(
                [
                    '',
                    cookie,
                ].map(async (requestCookie) => {
                    const response = await fetch(docServiceUrl, {
                        headers: {
                            cookie: requestCookie,
                        },
                    });
                    return {
                        request: `${response.status} ${await response.text()}`,
                        upgrade: await requestUpgrade({
                            url: docServiceUrl,
                            cookie: requestCookie,
                        }),
                    };
                }),
            );
            const crossOriginUpgrade = await requestUpgrade({
                url: docServiceUrl,
                cookie,
                origin: 'http://elsewhere.example',
            });

            assert.strictEquals(crossOriginUpgrade, HttpStatus.Forbidden);
            assert.deepEquals(results, [
                {
                    request: `${HttpStatus.Unauthorized} `,
                    upgrade: HttpStatus.Unauthorized,
                },
                {
                    request: `${HttpStatus.Ok} DocService /doc/1/c/websocket`,
                    upgrade: HttpStatus.SwitchingProtocols,
                },
            ]);
        } finally {
            Server.prototype.emit = originalEmit;
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
            await rm(dataDir, {
                recursive: true,
                force: true,
            });
        }
    });
});
