// cspell:word contenteditable
import {assert, assertWrap, waitUntil} from '@augment-vir/assert';
import {awaitedBlockingMap, createArray, HttpMethod} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {mkdir, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium, type Locator} from 'playwright';
import {parseUrl} from 'url-vir';
import {writeUpdate} from 'y-protocols/sync.js';
import {Doc, encodeStateAsUpdate} from 'yjs';
import {markdownTextName} from '../markdown-socket-route.js';
import {AppRoute} from '../server/app-route.js';
import {buildMessage, MarkdownMessageType} from '../server/markdown-sessions.js';
import {
    buildFileRoute,
    buildRouteUrl,
    logInAlice,
    logInBob,
    withTestServer,
} from '../server/test-server.mock.js';
import {UserRole} from '../user-role.js';

/** A valid 1x1 PNG, so the editor, preview, and PDF all have a real image to load. */
const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('document dashboard', () => {
    it('opens a nested Markdown file and exports it even with a missing image', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'drafts'));
            await writeFile(join(testServer.documentsDir, 'drafts', 'notes.md'), '');
            const browser = await chromium.launch();
            try {
                const context = await browser.newContext({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await context.routeWebSocket('**/*', () => {});
                const listPage = await context.newPage();
                await listPage.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await listPage.locator('[data-test-id=view-list]').click();
                await listPage.locator('[data-test-id=expand-folder]').click();
                const [page] = await Promise.all([
                    context.waitForEvent('page'),
                    listPage.locator('[data-test-id=document-row] .row-name').dblclick(),
                ]);
                await page.locator('#editor .cm-content').click();
                await page.keyboard.insertText('# Notes\n\n![Photo](missing.png)');
                await page.locator('[data-test-id=preview]').click();
                assert.strictEquals(
                    await page.frameLocator('#preview').locator('h1').innerText(),
                    'Notes',
                );
                const [download] = await Promise.all([
                    page.waitForEvent('download'),
                    page.locator('[data-test-id=pdf]').click(),
                ]);
                assert.deepEquals(
                    {
                        fileName: download.suggestedFilename(),
                        failure: await download.failure(),
                    },
                    {
                        fileName: 'notes.pdf',
                        failure: null,
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('shows the details of a clicked file and opens a double clicked one in a new tab', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'drafts'));
            await writeFile(join(testServer.documentsDir, 'drafts', 'inside.md'), '');
            await mkdir(join(testServer.documentsDir, 'outer', 'first'), {
                recursive: true,
            });
            await mkdir(join(testServer.documentsDir, 'outer', 'second'));
            await writeFile(join(testServer.documentsDir, 'notes.md'), 'some notes');
            const browser = await chromium.launch();
            try {
                const context = await browser.newContext({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await context.routeWebSocket('**/*', () => {});
                const page = await context.newPage();
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('[data-test-id=view-icons]').click();
                /** What is inside each folder takes its place between the two clicks. */
                const doubleClickedFolders = await awaitedBlockingMap(
                    [
                        'outer',
                        'drafts',
                    ],
                    async (folder) => {
                        await page
                            .locator('[data-test-id=folder-row] button', {
                                hasText: folder,
                            })
                            .dblclick();
                        const {search} = parseUrl(page.url());
                        await page.goBack();
                        return search;
                    },
                );
                const openedPaths = await awaitedBlockingMap(
                    [
                        'list',
                        'icons',
                        'columns',
                    ],
                    async (view) => {
                        await page.locator(`[data-test-id=view-${view}]`).click();
                        const file = page.locator('[data-test-id=document-row] button', {
                            hasText: 'notes',
                        });
                        const [opened] = await Promise.all([
                            context.waitForEvent('page'),
                            file.dblclick(),
                        ]);
                        await opened.waitForURL('**/documents/*');
                        const {pathname} = parseUrl(opened.url());
                        await opened.close();
                        return pathname;
                    },
                );

                await page.reload();
                await page.locator('[data-test-id=document-row] button').click();
                const details = await page
                    .locator('[data-test-id=file-details] dd')
                    .allInnerTexts();
                const filePath = await buildFileRoute({
                    testServer,
                    name: 'notes.md',
                });
                assert.deepEquals(
                    {
                        openedPaths,
                        doubleClickedFolders,
                        details: details.slice(0, 4),
                        openTabs: context.pages().length,
                    },
                    {
                        openedPaths: [
                            filePath,
                            filePath,
                            filePath,
                        ],
                        doubleClickedFolders: [
                            '?folder=outer',
                            '?folder=drafts',
                        ],
                        details: [
                            'Markdown',
                            '10 bytes',
                            'Documents',
                            'alice',
                        ],
                        openTabs: 1,
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('opens a double clicked file at the bottom of a narrow window', async () => {
        await withTestServer(async (testServer) => {
            await createArray(20, async (index) => {
                await writeFile(join(testServer.documentsDir, `notes-${index}.md`), '');
            });
            const browser = await chromium.launch();
            try {
                const context = await browser.newContext({
                    extraHTTPHeaders: await logInAlice(testServer),
                    viewport: {
                        width: 600,
                        height: 700,
                    },
                });
                await context.routeWebSocket('**/*', () => {});
                const page = await context.newPage();
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('[data-test-id=document-row]').nth(19).waitFor();
                /**
                 * The last row that the details pane, which has nothing to show yet, leaves in
                 * view.
                 */
                const position = assertWrap.isDefined(
                    await page.evaluate(() => {
                        const root = document
                            .querySelector('office-vir-app')
                            ?.shadowRoot?.querySelector('office-vir-home')?.shadowRoot;
                        const paneTop = root
                            ?.querySelector('office-vir-file-details')
                            ?.getBoundingClientRect().top;
                        return [
                            ...(root?.querySelectorAll('[data-test-id=document-row] .row-name') ||
                                []),
                        ]
                            .map((row) => row.getBoundingClientRect())
                            .filter((row) => row.bottom < (paneTop || 0))
                            .map((row) => {
                                return {
                                    x: row.x + 20,
                                    y: row.y + row.height / 2,
                                };
                            })
                            .at(-1);
                    }),
                );
                const [opened] = await Promise.all([
                    context.waitForEvent('page', {
                        timeout: 10_000,
                    }),
                    page.mouse.dblclick(position.x, position.y, {
                        delay: 50,
                    }),
                ]);
                await opened.waitForURL('**/documents/*');
            } finally {
                await browser.close();
            }
        });
    });
    it('selects a file with one press of Enter and opens it with the next', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'drafts'));
            await writeFile(join(testServer.documentsDir, 'drafts', 'notes.md'), '');
            const browser = await chromium.launch();
            try {
                const context = await browser.newContext({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await context.routeWebSocket('**/*', () => {});
                const page = await context.newPage();
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('[data-test-id=view-list]').click();
                await page.locator('[data-test-id=folder-row] .row-name').press('Enter');
                const file = page.locator('[data-test-id=document-row] .row-name');
                await file.press('Enter');
                await page.locator('[data-test-id=file-details]').waitFor();
                const openTabs = context.pages().length;
                const [opened] = await Promise.all([
                    context.waitForEvent('page'),
                    file.press('Enter'),
                ]);
                await opened.waitForURL('**/documents/*');

                assert.deepEquals(
                    {
                        openTabs,
                        opened: parseUrl(opened.url()).pathname,
                    },
                    {
                        openTabs: 1,
                        opened: await buildFileRoute({
                            testServer,
                            name: 'drafts/notes.md',
                        }),
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('uploads a file dropped on the details pane', async () => {
        await withTestServer(async (testServer) => {
            const browser = await chromium.launch();
            try {
                const context = await browser.newContext({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await context.routeWebSocket('**/*', () => {});
                const page = await context.newPage();
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('office-vir-file-details').evaluate((details) => {
                    const transfer = new DataTransfer();
                    transfer.items.add(new File(['some notes'], 'notes.md'));
                    details.dispatchEvent(
                        new DragEvent('drop', {
                            dataTransfer: transfer,
                            bubbles: true,
                            composed: true,
                            cancelable: true,
                        }),
                    );
                });
                await page.locator('[data-test-id=document-row]').waitFor();

                assert.strictEquals(
                    await readFile(join(testServer.documentsDir, 'notes.md'), 'utf8'),
                    'some notes',
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('opens a created document in a new tab', async () => {
        await withTestServer(async (testServer) => {
            const browser = await chromium.launch();
            try {
                const context = await browser.newContext({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await context.routeWebSocket('**/*', () => {});
                const page = await context.newPage();
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('[data-test-id=new]').click();
                await page.locator('[data-test-id=create-md]').click();
                await page.locator('[data-test-id=dialog-name] input').fill('notes');
                const [opened] = await Promise.all([
                    context.waitForEvent('page'),
                    page.locator('[data-test-id=dialog-submit]').click(),
                ]);
                await opened.locator('#editor .cm-content').waitFor();
                await page.locator('[data-test-id=document-row]').waitFor();

                assert.deepEquals(
                    {
                        opened: parseUrl(opened.url()).pathname,
                        page: parseUrl(page.url()).pathname,
                    },
                    {
                        opened: await buildFileRoute({
                            testServer,
                            name: 'notes.md',
                        }),
                        page: AppRoute.List,
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('creates a folder in the column that was right clicked', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'drafts'));
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('[data-test-id=view-columns]').click();
                await page.locator('[data-test-id=folder-row] .row-name').click();
                await page.waitForURL('**?folder=drafts');
                await page.locator('[data-test-id=new-menu]').first().click({
                    button: 'right',
                });
                await page.locator('[data-test-id=new-menu-folder]:visible').click();
                await page.locator('[data-test-id=dialog-name] input').fill('archive');
                await page.locator('[data-test-id=dialog-submit]').click();
                await page
                    .locator('[data-test-id=folder-row]', {
                        hasText: 'archive',
                    })
                    .waitFor();

                assert.deepEquals(
                    {
                        documents: (await readdir(testServer.documentsDir)).toSorted(),
                        drafts: await readdir(join(testServer.documentsDir, 'drafts')),
                    },
                    {
                        documents: [
                            'archive',
                            'drafts',
                        ],
                        drafts: [],
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('creates a document in the folder whose New menu was used', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'drafts'));
            const browser = await chromium.launch();
            try {
                const context = await browser.newContext({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await context.routeWebSocket('**/*', () => {});
                const page = await context.newPage();
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('[data-test-id=view-columns]').click();
                await page.locator('[data-test-id=folder-row] .row-name').click();
                await page.waitForURL('**?folder=drafts');

                await page.locator('[data-test-id=new-menu]').first().click({
                    button: 'right',
                });
                await page.locator('[data-test-id=new-menu-md]:visible').click();
                await page.locator('[data-test-id=dialog-name] input').fill('top');
                await Promise.all([
                    context.waitForEvent('page'),
                    page.locator('[data-test-id=dialog-submit]').click(),
                ]);

                await page.locator('[data-test-id=new]').click();
                await page.locator('[data-test-id=create-md]').click();
                await page.locator('[data-test-id=dialog-name] input').fill('nested');
                await Promise.all([
                    context.waitForEvent('page'),
                    page.locator('[data-test-id=dialog-submit]').click(),
                ]);

                assert.deepEquals(
                    {
                        documents: (await readdir(testServer.documentsDir)).toSorted(),
                        drafts: await readdir(join(testServer.documentsDir, 'drafts')),
                    },
                    {
                        documents: [
                            'drafts',
                            'top.md',
                        ],
                        drafts: [
                            'nested.md',
                        ],
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });

    it('opens the New menu from the background of every view but not from an entry', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'drafts'));
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );

                /** Fails by timing out when the New menu does not open. */
                async function openNewMenu() {
                    await page.locator('[data-test-id=new-menu]').click({
                        button: 'right',
                    });
                    await page.locator('[data-test-id=new-menu-folder]:visible').waitFor();
                    await page.keyboard.press('Escape');
                }

                await openNewMenu();
                await page.locator('[data-test-id=view-icons]').click();
                await openNewMenu();
                await page.locator('[data-test-id=folder-row] .tile-open').dblclick();
                await page.waitForURL('**?folder=drafts');
                await openNewMenu();
                await page.locator('[data-test-id=view-list]').click();
                await page.goBack();
                await page.locator('[data-test-id=folder-row] .row-name').click({
                    button: 'right',
                });
                await page.locator('[data-test-id=rename]:visible').waitFor();

                assert.strictEquals(
                    await page.locator('[data-test-id=new-menu-folder]:visible').count(),
                    0,
                );
            } finally {
                await browser.close();
            }
        });
    });

    it('searches every folder, creates a folder, and renames and trashes a document', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'drafts'));
            await writeFile(join(testServer.documentsDir, 'drafts', 'notes.md'), '');
            await writeFile(join(testServer.documentsDir, 'top.md'), '');
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('[data-test-id=view-list]').click();
                await page.locator('[data-test-id=search] input').fill('notes');
                await page
                    .locator('[data-test-id=document-row]', {
                        hasText: 'notes',
                    })
                    .waitFor();
                const foundCount = await page.locator('[data-test-id=document-row]').count();
                await page.locator('[data-test-id=search] input').fill('');

                await page.locator('[data-test-id=new]').click();
                await page.locator('[data-test-id=create-folder]').click();
                await page.locator('[data-test-id=dialog-name] input').fill('archive 1.0');
                await page.locator('[data-test-id=dialog-submit]').click();
                await page
                    .locator('[data-test-id=folder-row]', {
                        hasText: 'archive 1.0',
                    })
                    .waitFor();
                const afterCreate = (await readdir(testServer.documentsDir)).toSorted();

                await page
                    .locator('[data-test-id=folder-row]', {
                        hasText: 'archive 1.0',
                    })
                    .click({
                        button: 'right',
                    });
                await page.locator('[data-test-id=rename]:visible').click();
                const folderRenameValue = await page
                    .locator('[data-test-id=dialog-name] input')
                    .inputValue();
                await page.locator('[data-test-id=dialog-name] input').fill('archive');
                await page.locator('[data-test-id=dialog-submit]').click();
                await page.locator('[data-test-id=dialog-submit]').waitFor({
                    state: 'detached',
                });

                await page
                    .locator('[data-test-id=document-row]', {
                        hasText: 'top',
                    })
                    .click({
                        button: 'right',
                    });
                await page.locator('[data-test-id=rename]:visible').click();
                await page.locator('[data-test-id=dialog-name] input').fill('renamed');
                await page.locator('[data-test-id=dialog-submit]').click();
                await page
                    .locator('[data-test-id=document-row]', {
                        hasText: 'renamed',
                    })
                    .waitFor();
                const afterRename = (await readdir(testServer.documentsDir)).toSorted();

                await page
                    .locator('[data-test-id=document-row]', {
                        hasText: 'renamed',
                    })
                    .click({
                        button: 'right',
                    });
                await page.locator('[data-test-id=trash]:visible').click();
                await page.locator('[data-test-id=dialog-submit]').click();
                await page.locator('[data-test-id=document-row]').waitFor({
                    state: 'detached',
                });

                assert.deepEquals(
                    {
                        foundCount,
                        afterCreate,
                        folderRenameValue,
                        afterRename,
                        afterTrash: (await readdir(testServer.documentsDir)).toSorted(),
                    },
                    {
                        foundCount: 1,
                        afterCreate: [
                            'archive 1.0',
                            'drafts',
                            'top.md',
                        ],
                        folderRenameValue: 'archive 1.0',
                        afterRename: [
                            'archive',
                            'drafts',
                            'renamed.md',
                        ],
                        afterTrash: [
                            'archive',
                            'drafts',
                        ],
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('inserts picked, pasted, and dropped images and shows them in the preview and the PDF', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'drafts'));
            await writeFile(join(testServer.documentsDir, 'drafts', 'notes.md'), '');
            await writeFile(join(testServer.documentsDir, 'logo.png'), Buffer.from(png, 'base64'));
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await page.routeWebSocket('**/*', () => {});
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: await buildFileRoute({
                            testServer,
                            name: 'drafts/notes.md',
                        }),
                    }),
                );
                await page.locator('[data-test-id=insert-image]').click();
                await page.locator('[data-test-id=picker-image]').click();
                /** Hands the editor an image file the way a paste or a drop from the desktop does. */
                async function giveImage(eventType: 'paste' | 'drop', fileName: string) {
                    await page.locator('#editor .cm-content').evaluate(
                        (content, given) => {
                            const transfer = new DataTransfer();
                            transfer.items.add(
                                new File(
                                    [
                                        Uint8Array.from(atob(given.png), (character) => {
                                            return character.codePointAt(0) || 0;
                                        }),
                                    ],
                                    given.fileName,
                                ),
                            );
                            content.dispatchEvent(
                                given.eventType === 'paste'
                                    ? new ClipboardEvent('paste', {
                                          clipboardData: transfer,
                                          bubbles: true,
                                          cancelable: true,
                                      })
                                    : new DragEvent('drop', {
                                          dataTransfer: transfer,
                                          bubbles: true,
                                          cancelable: true,
                                      }),
                            );
                        },
                        {
                            png,
                            eventType,
                            fileName,
                        },
                    );
                    await page.locator('#editor .cm-content').getByText(fileName).waitFor();
                }
                await giveImage('paste', 'image.png');
                await giveImage('drop', 'dropped.png');
                await page.keyboard.insertText(
                    '\n\n![](https://example.invalid/a.png)<link rel="stylesheet" href="https://example.invalid/a.css">',
                );
                /** Every request that gets past the preview's content security policy. */
                const otherSiteRequests: string[] = [];
                await page.route('https://example.invalid/**', async (route) => {
                    otherSiteRequests.push(route.request().url());
                    await route.abort();
                });
                await page.locator('[data-test-id=preview]').click();
                const images = page.frameLocator('#preview').locator('img');
                await images.nth(3).waitFor({
                    state: 'attached',
                });
                /** The fourth image is the one from another site, which never loads. */
                await waitUntil.isTrue(async () => {
                    return await images.evaluateAll((elements) => {
                        return (
                            elements.filter((element) => {
                                return 'naturalWidth' in element && element.naturalWidth;
                            }).length === 3
                        );
                    });
                });
                const [download] = await Promise.all([
                    page.waitForEvent('download'),
                    page.locator('[data-test-id=pdf]').click(),
                ]);

                assert.deepEquals(
                    {
                        hasPdfImage: (await readFile(await download.path(), 'latin1')).includes(
                            '/Subtype /Image',
                        ),
                        lines: await page.locator('#editor .cm-line').allInnerTexts(),
                        widths: await images.evaluateAll((elements) => {
                            return elements.map((element) => {
                                return 'naturalWidth' in element ? element.naturalWidth : -1;
                            });
                        }),
                        files: (await readdir(join(testServer.documentsDir, 'drafts'))).toSorted(),
                        otherSiteRequests,
                    },
                    {
                        hasPdfImage: true,
                        lines: [
                            '![](../logo.png)![](image.png)![](dropped.png)',
                            '\n',
                            '![](https://example.invalid/a.png)<link rel="stylesheet" href="https://example.invalid/a.css">',
                        ],
                        widths: [
                            1,
                            1,
                            1,
                            0,
                        ],
                        files: [
                            'dropped.png',
                            'image.png',
                            'notes.md',
                        ],
                        otherSiteRequests: [],
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('moves dragged files and folders into and out of folders in every view', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'outer', 'inner'), {
                recursive: true,
            });
            await mkdir(join(testServer.documentsDir, 'other'));
            await writeFile(join(testServer.documentsDir, 'notes.md'), 'some notes');
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                const moves: string[] = [];
                page.on('request', (request) => {
                    if (request.url().endsWith(AppRoute.Move)) {
                        moves.push(request.postData() || '');
                    }
                });
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                function findRow(name: string) {
                    return page.locator('[data-test-id=folder-row], [data-test-id=document-row]', {
                        hasText: name,
                    });
                }
                /** Gives every entry once the server has moved `name`. */
                async function dragAndRead(name: string, target: Locator) {
                    await Promise.all([
                        page.waitForResponse((response) => response.url().endsWith(AppRoute.Move)),
                        findRow(name).dragTo(target),
                    ]);
                    return (
                        await readdir(testServer.documentsDir, {
                            recursive: true,
                        })
                    ).toSorted();
                }
                await page.locator('[data-test-id=view-icons]').click();
                const intoFolder = await dragAndRead('notes', findRow('outer'));
                await findRow('notes').waitFor({
                    state: 'detached',
                });
                await findRow('outer').click();
                const outOfFolder = await dragAndRead(
                    'notes',
                    page.locator('[data-test-id=root-folder]'),
                );
                await page.locator('[data-test-id=root-folder]').click();

                await page.locator('[data-test-id=view-list]').click();
                await page.locator('[data-test-id=expand-folder]').last().click();
                /** Neither can move there, so only the drag after them may send a request. */
                await findRow('outer').dragTo(findRow('inner'));
                await findRow('inner').dragTo(findRow('outer'));
                const ontoNestedFolder = await dragAndRead('notes', findRow('inner'));

                await page.locator('[data-test-id=view-columns]').click();
                await findRow('outer').click();
                /** The open folder moves, so the page follows it. */
                const openFolderMoved = await dragAndRead('outer', findRow('other'));
                await page.waitForURL((url) => {
                    return url.searchParams.get('folder') === 'other/outer';
                });
                await findRow('inner').waitFor();
                assert.deepEquals(
                    {
                        intoFolder,
                        outOfFolder,
                        ontoNestedFolder,
                        openFolderMoved,
                        moveCount: moves.length,
                        errors: await page.locator('[role=alert]').count(),
                    },
                    {
                        intoFolder: [
                            'other',
                            'outer',
                            'outer/inner',
                            'outer/notes.md',
                        ],
                        outOfFolder: [
                            'notes.md',
                            'other',
                            'outer',
                            'outer/inner',
                        ],
                        ontoNestedFolder: [
                            'other',
                            'outer',
                            'outer/inner',
                            'outer/inner/notes.md',
                        ],
                        openFolderMoved: [
                            'other',
                            'other/outer',
                            'other/outer/inner',
                            'other/outer/inner/notes.md',
                        ],
                        moveCount: 4,
                        errors: 0,
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('uploads a dropped file after a reload removed an item in the middle of its drag', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'outer'));
            await writeFile(join(testServer.documentsDir, 'notes.md'), 'some notes');
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                const folder = page.locator('[data-test-id=folder-row]');
                const file = page.locator('[data-test-id=document-row]');
                /** The list stops reloading during a drag, so this one has to be on its way already. */
                const heldReload = Promise.withResolvers<void>();
                await file.waitFor();
                await page.route(`**${AppRoute.Library}`, async (route) => {
                    await heldReload.promise;
                    await route.continue();
                });
                await page.waitForRequest((request) => request.url().endsWith(AppRoute.Library));
                await file.hover();
                await page.mouse.down();
                /** The first move only starts the drag. */
                await folder.hover();
                await folder.hover();
                await page.locator('.drop-target').waitFor();
                await rm(join(testServer.documentsDir, 'notes.md'));
                heldReload.resolve();
                await file.waitFor({
                    state: 'detached',
                });
                await page.locator('.ribbon').hover();
                const outlinedOutside = await page.locator('.drop-target').count();
                await page.mouse.up();

                await folder.evaluate((element) => {
                    const dataTransfer = new DataTransfer();
                    dataTransfer.items.add(new File(['dropped'], 'dropped.md'));
                    element.dispatchEvent(
                        new DragEvent('drop', {
                            bubbles: true,
                            composed: true,
                            cancelable: true,
                            dataTransfer,
                        }),
                    );
                });
                await file.waitFor();
                assert.deepEquals(
                    {
                        outlinedOutside,
                        entries: (await readdir(testServer.documentsDir)).toSorted(),
                    },
                    {
                        outlinedOutside: 0,
                        entries: [
                            'dropped.md',
                            'outer',
                        ],
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('selects all of a Markdown file from the keyboard, even one that is view only', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'shared.md'), '');
            const aliceHeaders = await logInAlice(testServer);
            const bobHeaders = await logInBob({
                testServer,
                userRole: UserRole.Restricted,
            });
            const url = buildRouteUrl({
                testServer,
                route: await buildFileRoute({
                    testServer,
                    name: 'shared.md',
                }),
            });
            const doc = new Doc();
            doc.getText(markdownTextName).insert(0, 'first\n\nlast');
            const textMessage = buildMessage(MarkdownMessageType.Sync, (encoder) => {
                writeUpdate(encoder, encodeStateAsUpdate(doc));
            });
            const browser = await chromium.launch();
            try {
                const selections = await awaitedBlockingMap(
                    [
                        aliceHeaders,
                        bobHeaders,
                    ],
                    async (extraHTTPHeaders) => {
                        const page = await browser.newPage({
                            extraHTTPHeaders,
                        });
                        await page.routeWebSocket('**/*', (socket) => {
                            socket.send(Buffer.from(textMessage));
                        });
                        await page.goto(url);
                        await page.locator('#editor .cm-content:focus').waitFor();
                        await page
                            .locator('.cm-line', {
                                hasText: 'last',
                            })
                            .waitFor();
                        await page.keyboard.press('ControlOrMeta+a');
                        await page.locator('.cm-selectionBackground').first().waitFor();
                        return {
                            selected: await page.evaluate(() => {
                                return globalThis.getSelection()?.toString();
                            }),
                            /** The selection is drawn behind the line, so it only shows through. */
                            isLineTranslucent: await page
                                .locator('.cm-activeLine')
                                .evaluate((line) => {
                                    return / \/ 0\.\d+\)$/.test(
                                        globalThis.getComputedStyle(line).backgroundColor,
                                    );
                                }),
                        };
                    },
                );
                assert.deepEquals(
                    selections,
                    createArray(2, () => {
                        return {
                            selected: 'first\n\nlast',
                            isLineTranslucent: true,
                        };
                    }),
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('offers a restricted user changes only to their own files', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'shared.md'), 'shared text');
            await logInAlice(testServer);
            const headers = await logInBob({
                testServer,
                userRole: UserRole.Restricted,
            });
            await fetch(
                buildRouteUrl({
                    testServer,
                    route: AppRoute.CreateDocument,
                }),
                {
                    method: HttpMethod.Post,
                    headers,
                    body: JSON.stringify({
                        name: 'own.md',
                    }),
                },
            );
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage({
                    extraHTTPHeaders: headers,
                });
                await page.routeWebSocket('**/*', () => {});
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('[data-test-id=view-list]').click();
                async function isDraggable(name: string) {
                    return await page
                        .locator('[data-test-id=document-row]', {
                            hasText: name,
                        })
                        .evaluate((row) => !!row.closest('[draggable=true]'));
                }
                const draggable = {
                    shared: await isDraggable('shared'),
                    own: await isDraggable('own'),
                };
                async function countDialogsAfterRename(name: string) {
                    const row = page.locator('[data-test-id=document-row]', {
                        hasText: name,
                    });
                    await row.click({
                        button: 'right',
                    });
                    await page.locator('[data-test-id=rename]:visible').click({
                        /** Playwright waits for a disabled item to become enabled. */
                        force: true,
                    });
                    const count = await page.locator('[data-test-id=dialog-submit]').count();
                    await page.keyboard.press('Escape');
                    return count;
                }
                const sharedDialogs = await countDialogsAfterRename('shared');
                const ownDialogs = await countDialogsAfterRename('own');

                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: await buildFileRoute({
                            testServer,
                            name: 'shared.md',
                        }),
                    }),
                );
                await page.locator('[data-test-id=view-only]').waitFor();

                assert.deepEquals(
                    {
                        draggable,
                        sharedDialogs,
                        ownDialogs,
                        isEditable: await page
                            .locator('#editor .cm-content')
                            .getAttribute('contenteditable'),
                        imageButtons: await page.locator('[data-test-id=insert-image]').count(),
                    },
                    {
                        draggable: {
                            shared: false,
                            own: true,
                        },
                        sharedDialogs: 0,
                        ownDialogs: 1,
                        isEditable: 'false',
                        imageButtons: 0,
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('keeps the open folder in the URL through back, forward, and reload', async () => {
        await withTestServer(async (testServer) => {
            /** Browsers encode the `'` that `encodeURIComponent` leaves alone. */
            const folder = "Q&A's 100% 1+2";
            await mkdir(join(testServer.documentsDir, folder));
            await writeFile(join(testServer.documentsDir, folder, 'inside.md'), '');
            await writeFile(join(testServer.documentsDir, 'top.md'), '');
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                const listUrl = buildRouteUrl({
                    testServer,
                    route: AppRoute.List,
                });
                async function waitForDocument(name: string) {
                    await page
                        .locator('[data-test-id=document-row]', {
                            hasText: name,
                        })
                        .waitFor();
                    const url = parseUrl(page.url());
                    return {
                        path: url.pathname,
                        /** `UrlEncoding.Decode` would split the folder at its decoded `&`. */
                        folder: decodeURIComponent(url.searchParams.folder?.[0] || ''),
                    };
                }
                await page.goto(listUrl);
                await page.locator('[data-test-id=view-list]').click();
                const opened = await waitForDocument('top');
                await page.locator('[data-test-id=folder-row] .row-name').dblclick();
                const entered = await waitForDocument('inside');
                await page.goBack();
                const afterBack = await waitForDocument('top');
                await page.goForward();
                const afterForward = await waitForDocument('inside');
                await page.reload();
                const afterReload = await waitForDocument('inside');
                await page.goto(`${listUrl}?folder=100%`);
                const unreadable = await waitForDocument('top');
                await page.goto(`${listUrl}?folder=${encodeURIComponent(folder.toLowerCase())}`);
                const otherCase = await waitForDocument('inside');

                const atTop = {
                    path: AppRoute.List,
                    folder: '',
                };
                const inFolder = {
                    path: AppRoute.List,
                    folder,
                };
                assert.deepEquals(
                    {
                        opened,
                        entered,
                        afterBack,
                        afterForward,
                        afterReload,
                        unreadable,
                        otherCase,
                    },
                    {
                        opened: atTop,
                        entered: inFolder,
                        afterBack: atTop,
                        afterForward: inFolder,
                        afterReload: inFolder,
                        unreadable: atTop,
                        otherCase: {
                            ...inFolder,
                            folder: folder.toLowerCase(),
                        },
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
    it('logs out from the account menu', async () => {
        await withTestServer(async (testServer) => {
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('[data-test-id=account]').click();
                await page.locator('[data-test-id=log-out]').click();
                await page.waitForURL((url) => url.pathname === AppRoute.Login);
                assert.strictEquals(parseUrl(page.url()).pathname, AppRoute.Login);
            } finally {
                await browser.close();
            }
        });
    });
});
