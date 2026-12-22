// cspell:word contenteditable
import {assert, waitUntil} from '@augment-vir/assert';
import {HttpMethod} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {parseUrl} from 'url-vir';
import {AppRoute} from '../server/app-route.js';
import {buildRouteUrl, logInAlice, logInBob, withTestServer} from '../server/test-server.mock.js';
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
                const page = await browser.newPage({
                    extraHTTPHeaders: await logInAlice(testServer),
                });
                await page.routeWebSocket('**/*', () => {});
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('[data-test-id=view-list]').click();
                await page.locator('[data-test-id=expand-folder]').click();
                await page.locator('[data-test-id=document-row] .row-name').click();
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
                        route: AppRoute.Edit,
                        search: {
                            name: 'drafts/notes.md',
                        },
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
                        route: AppRoute.Edit,
                        search: {
                            name: 'shared.md',
                        },
                    }),
                );
                await page.locator('[data-test-id=view-only]').waitFor();

                assert.deepEquals(
                    {
                        sharedDialogs,
                        ownDialogs,
                        isEditable: await page
                            .locator('#editor .cm-content')
                            .getAttribute('contenteditable'),
                        imageButtons: await page.locator('[data-test-id=insert-image]').count(),
                    },
                    {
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
});
