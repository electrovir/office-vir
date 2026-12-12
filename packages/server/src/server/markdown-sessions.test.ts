import {assert, assertWrap, waitUntil} from '@augment-vir/assert';
import {HttpMethod, HttpStatus, wait} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {PGlite} from '@electric-sql/pglite';
import {once} from 'node:events';
import {chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer, Server} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {buildUrl} from 'url-vir';
import WebSocket from 'ws';
import {WebsocketProvider} from 'y-websocket';
import {Doc} from 'yjs';
import {DataEntry} from '../file-paths.js';
import {markdownSocketRoute, markdownTextName} from '../markdown-socket-route.js';
import {AppRoute} from './app-route.js';
import {createAuthClient} from './auth.js';
import {createMarkdownLinkIndex} from './markdown-link-index.js';
import {installRequestRouting} from './request-router.js';
import {ensureSecrets} from './secrets.js';
import {saveUser} from './users.js';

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
            hasOpenDocuments(): boolean;
            logIn(): Promise<string>;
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
        const routing = installRequestRouting({
            dataDir,
            documentsDir,
            internalOrigin: origin,
            authClient: await createAuthClient({
                secrets: await ensureSecrets(dataDir),
                dataDir,
            }),
            editingSessions: new Map(),
            markdownLinks: await createMarkdownLinkIndex(new PGlite()),
            secureContext: undefined,
        });
        await saveUser({
            dataDir,
            userName: loginForm.name,
            password: loginForm.password,
        });
        await test({
            dataDir,
            documentsDir,
            hasOpenDocuments() {
                return routing.hasOpenDocuments();
            },
            origin,
            async logIn() {
                const response = await fetch(
                    buildUrl(origin, {
                        pathname: AppRoute.Login,
                    }).href,
                    {
                        method: HttpMethod.Post,
                        redirect: 'manual',
                        body: new URLSearchParams(loginForm),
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

/** An editor connected the way the browser's is, over a `y-websocket` provider. */
function connectEditor({
    origin,
    cookie,
    name,
}: Readonly<{origin: string; cookie: string; name: string}>) {
    const doc = new Doc();
    const provider = new WebsocketProvider(
        `${origin.replace('http', 'ws')}${markdownSocketRoute.directory}`,
        markdownSocketRoute.room,
        doc,
        {
            params: {
                name,
            },
            disableBc: true,
            /** The browser sends its session cookie on its own. */
            WebSocketPolyfill: class extends WebSocket {
                constructor(url: string, protocols?: string | string[]) {
                    super(url, protocols, {
                        headers: {
                            cookie,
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
        await withRoutedServer(async ({origin, documentsDir, hasOpenDocuments}) => {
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
                        buildUrl(origin, {
                            pathname: AppRoute.Edit,
                            search: {
                                name,
                            },
                        }).href,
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
            const first = connectEditor({
                origin,
                cookie: await logIn(),
                name: 'notes.md',
            });
            const second = connectEditor({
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
            const editor = connectEditor({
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
            const editor = connectEditor({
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
            const editor = connectEditor({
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
            const editor = connectEditor({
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
    it("keeps a viewer's text whole when it reconnects without having edited", async () => {
        await withRoutedServer(async ({origin, hasOpenDocuments, logIn}) => {
            const viewer = connectEditor({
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
            const first = connectEditor({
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

            const second = connectEditor({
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
                    missing: await readRefusalStatus({
                        origin,
                        cookie,
                        name: 'missing.md',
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
                    missing: HttpStatus.NotFound,
                    outsideFolder: HttpStatus.NotFound,
                },
            );
        });
    });
    it('closes an open socket once its user changes password, and only then', async () => {
        await withRoutedServer(async ({origin, dataDir, hasOpenDocuments, logIn}) => {
            const socket = new WebSocket(
                buildUrl(origin.replace('http', 'ws'), {
                    pathname: `${markdownSocketRoute.directory}/${markdownSocketRoute.room}`,
                    search: {
                        name: 'notes.md',
                    },
                }).href,
                {
                    headers: {
                        cookie: await logIn(),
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
