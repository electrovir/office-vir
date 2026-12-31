import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {parseUrl} from 'url-vir';
import {AppRoute} from '../server/app-route.js';
import {buildRouteUrl, logInAlice, withTestServer} from '../server/test-server.mock.js';

describe('app pages', () => {
    it('moves between pages without reloading, each at its own path', async () => {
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
                await page.locator('[data-test-id=view-list]').click();
                await page.locator('[data-test-id=folder-row] .row-name').dblclick();
                await page.waitForURL('**?folder=drafts');
                /** A reload would start over with a `window` that lacks this. */
                await page.evaluate(() => {
                    Object.assign(globalThis, {
                        isSameLoad: true,
                    });
                });
                async function readPage() {
                    const {pathname, search} = parseUrl(page.url());
                    return {
                        address: `${pathname}${search}`,
                        title: await page.title(),
                        isSameLoad: await page.evaluate(() => 'isSameLoad' in globalThis),
                    };
                }
                const usersTab = page.locator('[data-test-id=settings-tab]', {
                    hasText: 'Users',
                });

                await page.locator('[data-test-id=account]').click();
                await page.locator('[data-test-id=settings]').click();
                await page.locator('[data-test-id=own-role]').waitFor();
                const settings = await readPage();
                await usersTab.click();
                await page.locator('[data-test-id=user-row]').waitFor();
                const users = await readPage();
                await page.locator('a[aria-label=Documents]').click();
                await page.locator('[data-test-id=folder-row]').waitFor();
                const home = await readPage();
                await page.goBack();
                await page.locator('[data-test-id=user-row]').waitFor();
                const back = await readPage();
                await page.reload();
                await page.locator('[data-test-id=user-row]').waitFor();
                const reloaded = await readPage();

                const usersPage = {
                    address: AppRoute.SettingsUsers,
                    title: 'Settings',
                    isSameLoad: true,
                };
                assert.deepEquals(
                    {
                        settings,
                        users,
                        home,
                        back,
                        reloaded,
                    },
                    {
                        settings: {
                            ...usersPage,
                            address: AppRoute.Settings,
                        },
                        users: usersPage,
                        home: {
                            ...usersPage,
                            address: AppRoute.List,
                            title: 'office-vir',
                        },
                        back: usersPage,
                        reloaded: {
                            ...usersPage,
                            isSameLoad: false,
                        },
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
});
