import {assert, check, waitUntil} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {chromium} from 'playwright';
import {LauncherCommand} from '../launcher/launcher-ipc.js';
import {AppRoute} from '../server/app-route.js';
import {buildRouteUrl, logInAlice, logInBob, withTestServer} from '../server/test-server.mock.js';
import {isUserPassword, listUsers} from '../server/users.js';
import {UpdateStage} from '../updates-api.js';
import {UserRole} from '../user-role.js';

describe('settings page', () => {
    it('lets an admin add a user, change their role and password, and remove them', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage({
                    extraHTTPHeaders: headers,
                });
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('[data-test-id=account]').click();
                await page.locator('[data-test-id=settings]').click();
                await page
                    .locator('[data-test-id=settings-tab]', {
                        hasText: 'Users',
                    })
                    .click();
                await page.locator('[data-test-id=new-user-name] input').fill('bob');
                await page.locator('[data-test-id=new-user-password] input').fill('bob password');
                await page.locator('[data-test-id=add-user]').click();
                const bobRow = page.locator('[data-test-id=user-row]', {
                    hasText: 'bob',
                });
                await bobRow.locator('vira-dropdown').click();
                await page
                    .locator('vira-menu-item:visible', {
                        hasText: 'Restricted',
                    })
                    .click();
                await waitUntil(async () => {
                    return check.jsonEquals(await listUsers(testServer.dataDir), [
                        {
                            userName: 'alice',
                            userRole: UserRole.Admin,
                        },
                        {
                            userName: 'bob',
                            userRole: UserRole.Restricted,
                        },
                    ]);
                });

                await bobRow.locator('[data-test-id=reset-password]').click();
                await page
                    .locator('[data-test-id=reset-password-input] input')
                    .fill('new password');
                await page.locator('[data-test-id=user-dialog-submit]').click();
                await waitUntil(async () => {
                    return await isUserPassword({
                        dataDir: testServer.dataDir,
                        userName: 'bob',
                        password: 'new password',
                    });
                });

                await bobRow.locator('[data-test-id=remove]').click();
                await page.locator('[data-test-id=user-dialog-submit]').click();
                await waitUntil(async () => {
                    return check.jsonEquals(await listUsers(testServer.dataDir), [
                        {
                            userName: 'alice',
                            userRole: UserRole.Admin,
                        },
                    ]);
                });
            } finally {
                await browser.close();
            }
        });
    });
    it('checks for updates and follows what the launcher reports', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage({
                    extraHTTPHeaders: headers,
                });
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.Settings,
                    }),
                );
                await page
                    .locator('[data-test-id=settings-tab]', {
                        hasText: 'Settings',
                    })
                    .click();

                testServer.updateClient.handleMessage({
                    runningVersion: 'v1.0.0',
                    stage: UpdateStage.UpToDate,
                    latestVersion: 'v1.0.0',
                    checkedAt: 0,
                });
                const status = page.locator('[data-test-id=update-status]');
                await status
                    .filter({
                        hasText: 'No update found',
                    })
                    .waitFor();
                await page.locator('[data-test-id=check-for-updates]').click();
                await status
                    .filter({
                        hasText: 'Checking',
                    })
                    .waitFor();
                assert.deepEquals(testServer.launcherCommands, [
                    LauncherCommand.CheckForUpdates,
                ]);

                testServer.updateClient.handleMessage({
                    runningVersion: 'v1.0.0',
                    stage: UpdateStage.Downloading,
                    latestVersion: 'v1.0.1',
                });
                await status
                    .filter({
                        hasText: 'Found v1.0.1',
                    })
                    .waitFor();
            } finally {
                await browser.close();
            }
        });
    });
    it('shows another user their role and the legal notices, but no users', async () => {
        await withTestServer(async (testServer) => {
            await logInAlice(testServer);
            const headers = await logInBob({
                testServer,
                userRole: UserRole.Normal,
            });
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage({
                    extraHTTPHeaders: headers,
                });
                await page.goto(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.List,
                    }),
                );
                await page.locator('[data-test-id=account]').click();
                await page.locator('[data-test-id=settings]').click();
                const role = await page.locator('[data-test-id=own-role]').innerText();
                const tabs = await page.locator('[data-test-id=settings-tab]').allInnerTexts();
                await page.locator('[data-test-id=about]').click();
                await page.waitForURL(`**${AppRoute.About}`);

                assert.deepEquals(
                    {
                        hasRole: role.startsWith('Normal'),
                        tabs,
                        hasNotices: (await page.locator('main').innerText()).includes(
                            'Ascensio System SIA',
                        ),
                    },
                    {
                        hasRole: true,
                        tabs: [
                            'Account',
                        ],
                        hasNotices: true,
                    },
                );
            } finally {
                await browser.close();
            }
        });
    });
});
