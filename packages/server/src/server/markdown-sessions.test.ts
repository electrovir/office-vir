import {assert, assertWrap, waitUntil} from '@augment-vir/assert';
import {
    awaitedBlockingMap,
    DeferredPromise,
    HttpMethod,
    HttpStatus,
    wait,
} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {PGlite} from '@electric-sql/pglite';
import {once} from 'node:events';
import {chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {createServer, Server} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {assertWrapValidShape} from 'object-shape-tester';
import {chromium} from 'playwright';
import {buildUrl} from 'url-vir';
import WebSocket from 'ws';
import {readAuthMessage} from 'y-protocols/auth.js';
import {messageAuth, WebsocketProvider} from 'y-websocket';
import {Doc} from 'yjs';
import {buildDocumentPath} from '../document-path.js';
import {DataEntry} from '../file-paths.js';
import {libraryShape} from '../library-api.js';
import {markdownSocketRoute, markdownTextName} from '../markdown-socket-route.js';
import {SaveRefusal} from '../save-refusal.js';
import {UserRole} from '../user-role.js';
import {PathMap} from '../util/path-map.js';
import {AppRoute} from './app-route.js';
import {createAuthClient} from './auth.js';
import {createFileRecords, type FileRecords} from './file-records.js';
import {createMarkdownLinkIndex} from './markdown-link-index.js';
import {installRequestRouting} from './request-router.js';
import {ensureSecrets} from './secrets.js';
import {createUpdateClient} from './update-client.js';
import {addUser, saveUser} from './users.js';

const loginForm = {
    name: 'alice',
    password: 'correct password',
};

/** Serves the real request routing, with a markdown file and a text file in the documents folder. */
async function withRoutedServer(
    test: (
        context: Readonly<{
            documentsDir: string;
            origin: string;
            dataDir: string;
            fileRecords: FileRecords;
            hasOpenDocuments(): boolean;
            /** Logs in as alice, who is an admin, unless given another user. */
            logIn(form?: Readonly<typeof loginForm> | undefined): Promise<string>;
        }>,
    ) => Promise<void>,
) {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Only reassigned to `Server.prototype.emit` to restore it.
    const originalEmit = Server.prototype.emit;
    const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-markdown-'));
    const documentsDir = join(dataDir, DataEntry.Documents);
    const server = createServer();
    /** Node closes upgrades on a server with no `upgrade` listener, which DocService always adds. */
    server.on('upgrade', (_request, socket) => {
        socket.destroy();
    });
    try {
        await mkdir(documentsDir);
        await writeFile(join(documentsDir, 'notes.md'), 'start\n');
        await writeFile(join(documentsDir, 'plain.txt'), 'start\n');
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const origin = buildUrl('http://127.0.0.1', {
            port: assertWrap.isNotString(assertWrap.isDefined(server.address())).port,
        }).origin;
        const fileRecords = await createFileRecords(new PGlite());
        const routing = installRequestRouting({
            dataDir,
            documentsDir,
            internalOrigin: origin,
            authClient: await createAuthClient({
                secrets: await ensureSecrets(dataDir),
                dataDir,
            }),
            editingSessions: new PathMap(),
            markdownLinks: await createMarkdownLinkIndex(new PGlite()),
            fileRecords,
            updateClient: createUpdateClient(() => {}),
            secureContext: undefined,
        });
        await saveUser({
            dataDir,
            userName: loginForm.name,
            password: loginForm.password,
        });
        await test({
            dataDir,
            fileRecords,
            documentsDir,
            hasOpenDocuments() {
                return routing.hasOpenDocuments();
            },
            origin,
            async logIn(form = loginForm) {
                const response = await fetch(
                    buildUrl(origin, {
                        pathname: AppRoute.Login,
                    }).href,
                    {
                        method: HttpMethod.Post,
                        redirect: 'manual',
                        body: new URLSearchParams(form),
                    },
                );
                return response.headers
                    .getSetCookie()
                    .map((setCookie) => setCookie.split(';')[0])
                    .join('; ');
            },
        });
    } finally {
        Server.prototype.emit = originalEmit;
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        await rm(dataDir, {
            recursive: true,
            force: true,
        });
    }
}

/** The URL of the page that opens the file at `name`. */
async function buildFileUrl({
    origin,
    cookie,
    name,
}: Readonly<{origin: string; cookie: string; name: string}>) {
    const library = assertWrapValidShape(
        await (
            await fetch(
                buildUrl(origin, {
                    pathname: AppRoute.Library,
                }).href,
                {
                    headers: {
                        cookie,
                    },
                },
            )
        ).json(),
        libraryShape,
    );
    return buildUrl(origin, {
        pathname: buildDocumentPath(
            assertWrap.isDefined(library.documents.find((file) => file.name === name)).id,
        ),
    }).href;
}

/** Opens the editor page of `name` and gives the id it holds for the file. */
async function openEditorPage(params: Readonly<{origin: string; cookie: string; name: string}>) {
    const response = await fetch(await buildFileUrl(params), {
        headers: {
            cookie: params.cookie,
        },
    });
    return assertWrap.isDefined((await response.text()).match(/data-file-id="([^"]+)"/)?.[1]);
}

/** An editor connected the way the browser's is, over a `y-websocket` provider. */
async function connectEditor(params: Readonly<{origin: string; cookie: string; name: string}>) {
    const fileId = await openEditorPage(params);
    const doc = new Doc();
    const provider = new WebsocketProvider(
        `${params.origin.replace('http', 'ws')}${markdownSocketRoute.directory}`,
        markdownSocketRoute.room,
        doc,
        {
            params: {
                name: params.name,
                fileId,
            },
            disableBc: true,
            /** The browser sends its session cookie on its own. */
            WebSocketPolyfill: class extends WebSocket {
                constructor(url: string, protocols?: string | string[]) {
                    super(url, protocols, {
                        headers: {
                            cookie: params.cookie,
                        },
                    });
                }
            } as unknown as typeof globalThis.WebSocket,
        },
    );
    return {
        text: doc.getText(markdownTextName),
        provider,
        disconnect() {
            provider.destroy();
            /** The provider leaves the awareness it created running. */
            provider.awareness.destroy();
        },
    };
}

/** The status that `route` answers a logged in POST of `body` with. */
async function postJson({
    origin,
    cookie,
    route,
    body,
}: Readonly<{origin: string; cookie: string; route: AppRoute; body: unknown}>) {
    const response = await fetch(
        buildUrl(origin, {
            pathname: route,
        }).href,
        {
            method: HttpMethod.Post,
            headers: {
                cookie,
            },
            body: JSON.stringify(body),
        },
    );
    return response.status;
}

/** The status of the response a WebSocket connection to `name` is refused with. */
async function readRefusalStatus({
    origin,
    cookie,
    name,
}: Readonly<{origin: string; cookie: string; name: string}>) {
    return await new Promise<number | undefined>((resolve, reject) => {
        const socket = new WebSocket(
            buildUrl(origin.replace('http', 'ws'), {
                pathname: `${markdownSocketRoute.directory}/${markdownSocketRoute.room}`,
                search: {
                    name,
                    fileId: 'any',
                },
            }).href,
            {
                headers: {
                    cookie,
                },
            },
        );
        socket.on('unexpected-response', (_request, response) => {
            resolve(response.statusCode);
            socket.terminate();
        });
        socket.on('open', () => {
            socket.terminate();
            resolve(undefined);
        });
        socket.on('error', reject);
    });
}

describe('markdown editor WebSocket', () => {
    it('keeps separate Markdown files isolated in two tabs of one browser', async () => {
        await withRoutedServer(async ({origin, documentsDir, hasOpenDocuments, logIn}) => {
            await writeFile(join(documentsDir, 'other.md'), 'other');
            const browser = await chromium.launch();
            try {
                const context = await browser.newContext();
                await context.request.post(
                    buildUrl(origin, {
                        pathname: AppRoute.Login,
                    }).href,
                    {
                        form: loginForm,
                    },
                );
                async function openTab({
                    name,
                    expectedText,
                }: Readonly<{
                    name: string;
                    expectedText: string;
                }>) {
                    const page = await context.newPage();
                    await page.goto(
                        await buildFileUrl({
                            origin,
                            cookie: await logIn(),
                            name,
                        }),
                    );
                    const editor = page.locator('#editor .cm-content');
                    await waitUntil(async () => (await editor.innerText()).includes(expectedText));
                    return editor;
                }
                const first = await openTab({
                    name: 'notes.md',
                    expectedText: 'start',
                });
                await openTab({
                    name: 'other.md',
                    expectedText: 'other',
                });
                await first.press('Home');
                await first.pressSequentially('edited ');
                await waitUntil(async () => {
                    return (await readFile(join(documentsDir, 'notes.md'), 'utf8')).includes(
                        'edited',
                    );
                });
            } finally {
                await browser.close();
            }
            await waitUntil(() => !hasOpenDocuments());
            assert.deepEquals(
                await Promise.all([
                    readFile(join(documentsDir, 'notes.md'), 'utf8'),
                    readFile(join(documentsDir, 'other.md'), 'utf8'),
                ]),
                [
                    'edited start\n',
                    'other',
                ],
            );
        });
    });
    it('syncs two editors and saves the text to the file', async () => {
        await withRoutedServer(async ({origin, documentsDir, logIn}) => {
            const first = await connectEditor({
                origin,
                cookie: await logIn(),
                name: 'notes.md',
            });
            const second = await connectEditor({
                origin,
                cookie: await logIn(),
                name: 'notes.md',
            });
            await waitUntil(() => first.text.toJSON() === 'start\n');
            await waitUntil(() => second.text.toJSON() === 'start\n');

            first.text.insert(0, 'first ');
            await waitUntil(() => second.text.toJSON() === 'first start\n');
            second.text.insert(second.text.length, 'second\n');
            await waitUntil(() => first.text.toJSON() === 'first start\nsecond\n');
            first.disconnect();
            second.disconnect();

            await waitUntil(async () => {
                return (
                    (await readFile(join(documentsDir, 'notes.md'), 'utf8')) ===
                    'first start\nsecond\n'
                );
            });
            assert.deepEquals(await readdir(documentsDir), [
                'notes.md',
                'plain.txt',
            ]);
        });
    });
    it("rewrites an open file's image link in its editors when the image moves", async () => {
        await withRoutedServer(async ({origin, documentsDir, logIn}) => {
            await writeFile(join(documentsDir, 'notes.md'), '![](pic.png)\n');
            await writeFile(join(documentsDir, 'pic.png'), 'pic');
            await mkdir(join(documentsDir, 'pics'));
            const cookie = await logIn();
            const editor = await connectEditor({
                origin,
                cookie,
                name: 'notes.md',
            });
            await waitUntil(() => editor.text.toJSON() === '![](pic.png)\n');
            /** Not saved yet when the image moves. */
            editor.text.insert(0, 'typed ');

            assert.strictEquals(
                await postJson({
                    origin,
                    cookie,
                    route: AppRoute.Move,
                    body: {
                        from: 'pic.png',
                        to: 'pics/pic.png',
                    },
                }),
                HttpStatus.NoContent,
            );

            await waitUntil(() => editor.text.toJSON() === 'typed ![](pics/pic.png)\n');
            editor.text.insert(editor.text.length, 'after\n');
            editor.disconnect();
            await waitUntil(async () => {
                return (
                    (await readFile(join(documentsDir, 'notes.md'), 'utf8')) ===
                    'typed ![](pics/pic.png)\nafter\n'
                );
            });
        });
    });
    it("moves a file's saved history with it and deletes it with the file", async () => {
        await withRoutedServer(async ({origin, dataDir, documentsDir, hasOpenDocuments, logIn}) => {
            const cookie = await logIn();
            const editor = await connectEditor({
                origin,
                cookie,
                name: 'notes.md',
            });
            await waitUntil(() => editor.text.toJSON() === 'start\n');
            editor.disconnect();
            await waitUntil(() => !hasOpenDocuments());
            await mkdir(join(documentsDir, 'folder'));
            async function postAndListHistory(route: AppRoute, body: unknown) {
                return {
                    status: await postJson({
                        origin,
                        cookie,
                        route,
                        body,
                    }),
                    history: await readdir(join(dataDir, DataEntry.MarkdownHistory)),
                };
            }

            const histories = [
                {
                    status: HttpStatus.NoContent,
                    history: await readdir(join(dataDir, DataEntry.MarkdownHistory)),
                },
                await postAndListHistory(AppRoute.Move, {
                    from: 'notes.md',
                    to: 'folder/notes.md',
                }),
                await postAndListHistory(AppRoute.Move, {
                    from: 'folder',
                    to: 'archive',
                }),
                await postAndListHistory(AppRoute.Trash, {
                    name: 'archive',
                }),
            ];

            assert.deepEquals(
                {
                    statuses: histories.map(({status}) => status),
                    historyCounts: histories.map(({history}) => history.length),
                    distinctHistoryCount: new Set(histories.flatMap(({history}) => history)).size,
                },
                {
                    statuses: [
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
                        HttpStatus.NoContent,
                    ],
                    historyCounts: [
                        1,
                        1,
                        1,
                        0,
                    ],
                    distinctHistoryCount: 3,
                },
            );
        });
    });
    it('keeps edits whose save failed until a later save lands, even with no editor left', async () => {
        await withRoutedServer(async ({origin, documentsDir, hasOpenDocuments, logIn}) => {
            const editor = await connectEditor({
                origin,
                cookie: await logIn(),
                name: 'notes.md',
            });
            await waitUntil(() => editor.text.toJSON() === 'start\n');
            await chmod(documentsDir, 0o500);
            try {
                editor.text.insert(0, 'edited ');
                await waitUntil(() => editor.provider.synced);
                editor.disconnect();
                /** Longer than the wait before a save, so a save has failed by now. */
                await wait({
                    seconds: 2,
                });
                assert.isTrue(hasOpenDocuments());
            } finally {
                await chmod(documentsDir, 0o700);
            }
            await waitUntil(() => !hasOpenDocuments(), {
                timeout: {
                    seconds: 10,
                },
            });

            assert.strictEquals(
                await readFile(join(documentsDir, 'notes.md'), 'utf8'),
                'edited start\n',
            );
        });
    });
    it("keeps an editor's text whole when it reconnects after the server closed the file", async () => {
        await withRoutedServer(async ({origin, documentsDir, hasOpenDocuments, logIn}) => {
            const editor = await connectEditor({
                origin,
                cookie: await logIn(),
                name: 'notes.md',
            });
            await waitUntil(() => editor.text.toJSON() === 'start\n');
            editor.text.insert(0, 'edited ');
            await waitUntil(async () => {
                return (
                    (await readFile(join(documentsDir, 'notes.md'), 'utf8')) === 'edited start\n'
                );
            });
            editor.provider.disconnect();
            await waitUntil(() => !hasOpenDocuments());

            editor.text.insert(editor.text.length, 'offline\n');
            editor.provider.connect();
            await waitUntil(() => editor.provider.synced);
            editor.disconnect();
            await waitUntil(() => !hasOpenDocuments());

            assert.deepEquals(
                {
                    editor: editor.text.toJSON(),
                    file: await readFile(join(documentsDir, 'notes.md'), 'utf8'),
                },
                {
                    editor: 'edited start\noffline\n',
                    file: 'edited start\noffline\n',
                },
            );
        });
    });
    it('keeps editors together, and saves, when the letter case of an open file changes on disk', async () => {
        await withRoutedServer(async ({origin, documentsDir, hasOpenDocuments, logIn}) => {
            const cookie = await logIn();
            const first = await connectEditor({
                origin,
                cookie,
                name: 'notes.md',
            });
            await waitUntil(() => first.text.toJSON() === 'start\n');
            await rename(join(documentsDir, 'notes.md'), join(documentsDir, 'NOTES.md'));
            const second = await connectEditor({
                origin,
                cookie,
                name: 'NOTES.md',
            });
            await waitUntil(() => second.text.toJSON() === 'start\n');
            first.text.insert(0, 'edited ');
            await waitUntil(() => second.text.toJSON() === 'edited start\n');
            first.disconnect();
            second.disconnect();
            await waitUntil(() => !hasOpenDocuments());

            assert.strictEquals(
                await readFile(join(documentsDir, 'NOTES.md'), 'utf8'),
                'edited start\n',
            );
        });
    });
    it("keeps an editor's text whole when it reconnects after the file's letter case changed", async () => {
        await withRoutedServer(async ({origin, documentsDir, hasOpenDocuments, logIn}) => {
            const editor = await connectEditor({
                origin,
                cookie: await logIn(),
                name: 'notes.md',
            });
            await waitUntil(() => editor.text.toJSON() === 'start\n');
            editor.provider.disconnect();
            await waitUntil(() => !hasOpenDocuments());
            await rename(join(documentsDir, 'notes.md'), join(documentsDir, 'NOTES.md'));

            editor.provider.connect();
            await waitUntil(() => editor.provider.synced);
            editor.disconnect();
            await waitUntil(() => !hasOpenDocuments());

            assert.strictEquals(editor.text.toJSON(), 'start\n');
        });
    });
    it("keeps a viewer's text whole when it reconnects without having edited", async () => {
        await withRoutedServer(async ({origin, hasOpenDocuments, logIn}) => {
            const viewer = await connectEditor({
                origin,
                cookie: await logIn(),
                name: 'notes.md',
            });
            await waitUntil(() => viewer.text.toJSON() === 'start\n');
            viewer.provider.disconnect();
            await waitUntil(() => !hasOpenDocuments());

            viewer.provider.connect();
            await waitUntil(() => viewer.provider.synced);
            viewer.disconnect();
            await waitUntil(() => !hasOpenDocuments());

            assert.strictEquals(viewer.text.toJSON(), 'start\n');
        });
    });
    it('shows an edit made to the file while no editor had it open', async () => {
        await withRoutedServer(async ({origin, documentsDir, hasOpenDocuments, logIn}) => {
            const first = await connectEditor({
                origin,
                cookie: await logIn(),
                name: 'notes.md',
            });
            await waitUntil(() => first.text.toJSON() === 'start\n');
            first.text.insert(0, 'edited ');
            await waitUntil(async () => {
                return (
                    (await readFile(join(documentsDir, 'notes.md'), 'utf8')) === 'edited start\n'
                );
            });
            first.disconnect();
            await waitUntil(() => !hasOpenDocuments());
            await writeFile(join(documentsDir, 'notes.md'), 'changed outside\n');

            const second = await connectEditor({
                origin,
                cookie: await logIn(),
                name: 'notes.md',
            });
            await waitUntil(() => second.provider.synced);
            second.disconnect();
            await waitUntil(() => !hasOpenDocuments());

            assert.strictEquals(second.text.toJSON(), 'changed outside\n');
        });
    });
    it('refuses sockets without a session and for files that are not markdown', async () => {
        await withRoutedServer(async ({origin, logIn}) => {
            const cookie = await logIn();

            assert.deepEquals(
                {
                    withoutSession: await readRefusalStatus({
                        origin,
                        cookie: '',
                        name: 'notes.md',
                    }),
                    notMarkdown: await readRefusalStatus({
                        origin,
                        cookie,
                        name: 'plain.txt',
                    }),
                    outsideFolder: await readRefusalStatus({
                        origin,
                        cookie,
                        name: '../notes.md',
                    }),
                },
                {
                    withoutSession: HttpStatus.Unauthorized,
                    notMarkdown: HttpStatus.NotFound,
                    outsideFolder: HttpStatus.NotFound,
                },
            );
        });
    });
    it('shows a restricted user the edits of others but drops theirs', async () => {
        await withRoutedServer(async ({origin, dataDir, documentsDir, fileRecords, logIn}) => {
            const bob = {
                name: 'bob',
                password: 'bob password',
            };
            await addUser({
                dataDir,
                fileRecords,
                userName: bob.name,
                password: bob.password,
                userRole: UserRole.Restricted,
            });
            const aliceEditor = await connectEditor({
                origin,
                cookie: await logIn(),
                name: 'notes.md',
            });
            const bobEditor = await connectEditor({
                origin,
                cookie: await logIn(bob),
                name: 'notes.md',
            });
            await waitUntil(() => {
                return [
                    aliceEditor,
                    bobEditor,
                ].every(({text}) => text.toJSON() === 'start\n');
            });

            bobEditor.text.insert(0, 'bob ');
            aliceEditor.text.insert(0, 'alice ');
            await waitUntil(() => bobEditor.text.toJSON().includes('alice '));
            await waitUntil(async () => {
                return (await readFile(join(documentsDir, 'notes.md'), 'utf8')).includes('alice ');
            });
            const aliceText = aliceEditor.text.toJSON();
            aliceEditor.disconnect();
            bobEditor.disconnect();

            assert.deepEquals(
                {
                    aliceText,
                    file: await readFile(join(documentsDir, 'notes.md'), 'utf8'),
                },
                {
                    aliceText: 'alice start\n',
                    file: 'alice start\n',
                },
            );
        });
    });
    it('refuses an editor whose file was replaced by another of the same name', async () => {
        await withRoutedServer(async ({origin, documentsDir, hasOpenDocuments, logIn}) => {
            const cookie = await logIn();
            const editor = await connectEditor({
                origin,
                cookie,
                name: 'notes.md',
            });
            await waitUntil(() => editor.text.toJSON() === 'start\n');
            editor.provider.disconnect();
            await waitUntil(() => !hasOpenDocuments());
            const statuses = await awaitedBlockingMap(
                [
                    AppRoute.Trash,
                    AppRoute.CreateDocument,
                ],
                async (route) => {
                    return await postJson({
                        origin,
                        cookie,
                        route,
                        body: {
                            name: 'notes.md',
                        },
                    });
                },
            );
            const refusal = new DeferredPromise<string>();
            editor.provider.messageHandlers[messageAuth] = (_encoder, decoder) => {
                readAuthMessage(decoder, editor.provider.doc, (_doc, reason) => {
                    refusal.resolve(reason);
                });
            };
            editor.text.insert(0, 'stale ');
            editor.provider.connect();
            const reason = await refusal.promise;
            editor.disconnect();
            await waitUntil(() => !hasOpenDocuments());

            assert.deepEquals(
                {
                    statuses,
                    reason,
                    file: await readFile(join(documentsDir, 'notes.md'), 'utf8'),
                },
                {
                    statuses: [
                        HttpStatus.NoContent,
                        HttpStatus.Ok,
                    ],
                    reason: SaveRefusal.FileGone,
                    file: '',
                },
            );
        });
    });
    it('does not bring back a file that was deleted while open', async () => {
        await withRoutedServer(async ({origin, documentsDir, hasOpenDocuments, logIn}) => {
            const editor = await connectEditor({
                origin,
                cookie: await logIn(),
                name: 'notes.md',
            });
            await waitUntil(() => editor.text.toJSON() === 'start\n');
            await rm(join(documentsDir, 'notes.md'));
            editor.text.insert(0, 'edited ');
            await waitUntil(() => !hasOpenDocuments());
            editor.disconnect();

            assert.deepEquals(await readdir(documentsDir), [
                'plain.txt',
            ]);
        });
    });
    it('does not save an edit whose user may no longer change the file', async () => {
        await withRoutedServer(
            async ({origin, dataDir, documentsDir, fileRecords, hasOpenDocuments, logIn}) => {
                await fileRecords.record({
                    path: 'notes.md',
                    userName: 'bob',
                });
                const editor = await connectEditor({
                    origin,
                    cookie: await logIn(),
                    name: 'notes.md',
                });
                await waitUntil(() => editor.text.toJSON() === 'start\n');
                await waitUntil(async () => {
                    return (await readdir(join(dataDir, DataEntry.MarkdownHistory)).catch(() => []))
                        .length;
                });
                /** Written directly, since changing a role through the server closes the socket too. */
                const usersPath = join(dataDir, DataEntry.Users);
                editor.text.insert(0, 'edited ');
                await writeFile(
                    usersPath,
                    (await readFile(usersPath, 'utf8')).replaceAll(
                        UserRole.Admin,
                        UserRole.Restricted,
                    ),
                );
                await waitUntil(() => !hasOpenDocuments());
                editor.disconnect();

                assert.strictEquals(
                    await readFile(join(documentsDir, 'notes.md'), 'utf8'),
                    'start\n',
                );
            },
        );
    });
    it('closes an open socket once its user changes password, and only then', async () => {
        await withRoutedServer(async ({origin, dataDir, hasOpenDocuments, logIn}) => {
            const cookie = await logIn();
            const socket = new WebSocket(
                buildUrl(origin.replace('http', 'ws'), {
                    pathname: `${markdownSocketRoute.directory}/${markdownSocketRoute.room}`,
                    search: {
                        name: 'notes.md',
                        fileId: await openEditorPage({
                            origin,
                            cookie,
                            name: 'notes.md',
                        }),
                    },
                }).href,
                {
                    headers: {
                        cookie,
                    },
                },
            );
            await once(socket, 'open');
            const closed = once(socket, 'close');

            await saveUser({
                dataDir,
                userName: 'bob',
                password: 'bob password',
            });
            await saveUser({
                dataDir,
                userName: 'bob',
                password: 'new bob password',
            });
            assert.strictEquals(socket.readyState, socket.OPEN);
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'new password',
            });

            await closed;
            await waitUntil(() => !hasOpenDocuments());
        });
    });
});
