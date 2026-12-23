import {assert} from '@augment-vir/assert';
import {HttpStatus} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {LauncherCommand} from '../launcher/launcher-ipc.js';
import {UpdateStage} from '../updates-api.js';
import {UserRole} from '../user-role.js';
import {toPathKey} from '../util/path-key.js';
import {AppRoute} from './app-route.js';
import {
    buildRouteUrl,
    fetchText,
    logIn,
    logInAlice,
    logInBob,
    postJson,
    withTestServer,
} from './test-server.mock.js';
import {listUsers} from './users.js';

describe('settingsRoutes', () => {
    it('lets an admin add a user, list everyone, and change a role', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            const carol = {
                userName: 'carol',
                password: 'carol password',
                userRole: UserRole.Restricted,
            };

            const statuses = {
                added: await postJson({
                    testServer,
                    headers,
                    route: AppRoute.AddUser,
                    body: carol,
                }),
                addedAgain: await postJson({
                    testServer,
                    headers,
                    route: AppRoute.AddUser,
                    body: {
                        ...carol,
                        password: 'stolen',
                    },
                }),
                unknownRole: await postJson({
                    testServer,
                    headers,
                    route: AppRoute.AddUser,
                    body: {
                        ...carol,
                        userName: 'dave',
                        userRole: 'owner',
                    },
                }),
                changed: await postJson({
                    testServer,
                    headers,
                    route: AppRoute.SetUserRole,
                    body: {
                        userName: 'carol',
                        userRole: UserRole.Normal,
                    },
                }),
                lastAdmin: await postJson({
                    testServer,
                    headers,
                    route: AppRoute.SetUserRole,
                    body: {
                        userName: 'alice',
                        userRole: UserRole.Normal,
                    },
                }),
                carolLogsIn: (
                    await logIn({
                        testServer,
                        userName: carol.userName,
                        password: carol.password,
                    })
                ).status,
            };
            const users = await fetchText({
                testServer,
                headers,
                route: AppRoute.Users,
            });

            assert.deepEquals(
                {
                    statuses,
                    users: JSON.parse(users.body),
                },
                {
                    statuses: {
                        added: HttpStatus.NoContent,
                        addedAgain: HttpStatus.Conflict,
                        unknownRole: HttpStatus.BadRequest,
                        changed: HttpStatus.NoContent,
                        lastAdmin: HttpStatus.Conflict,
                        carolLogsIn: HttpStatus.SeeOther,
                    },
                    users: [
                        {
                            userName: 'alice',
                            userRole: UserRole.Admin,
                        },
                        {
                            userName: 'carol',
                            userRole: UserRole.Normal,
                        },
                    ],
                },
            );
        });
    });
    it('lets an admin reset a password and remove a user, but not the last admin', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            const bobHeaders = await logInBob({
                testServer,
                userRole: UserRole.Restricted,
            });
            async function post(
                route: AppRoute.SetUserPassword | AppRoute.RemoveUser,
                body: unknown,
            ) {
                return await postJson({
                    testServer,
                    headers,
                    route,
                    body,
                });
            }
            async function logInBobWith(password: string) {
                return (
                    await logIn({
                        testServer,
                        userName: 'bob',
                        password,
                    })
                ).status;
            }
            const bob = {
                userName: 'bob',
            };

            assert.deepEquals(
                {
                    emptyPassword: await post(AppRoute.SetUserPassword, {
                        ...bob,
                        password: '',
                    }),
                    unknownUser: await post(AppRoute.SetUserPassword, {
                        userName: 'carol',
                        password: 'carol password',
                    }),
                    reset: await post(AppRoute.SetUserPassword, {
                        ...bob,
                        password: 'new password',
                    }),
                    oldSession: (
                        await fetchText({
                            testServer,
                            headers: bobHeaders,
                            route: AppRoute.Settings,
                        })
                    ).status,
                    oldPassword: await logInBobWith('bob password'),
                    newPassword: await logInBobWith('new password'),
                    removed: await post(AppRoute.RemoveUser, bob),
                    removedAgain: await post(AppRoute.RemoveUser, bob),
                    removedLogin: await logInBobWith('new password'),
                    lastAdmin: await post(AppRoute.RemoveUser, {
                        userName: 'alice',
                    }),
                    users: await listUsers(testServer.dataDir),
                },
                {
                    emptyPassword: HttpStatus.BadRequest,
                    unknownUser: HttpStatus.NotFound,
                    reset: HttpStatus.NoContent,
                    oldSession: HttpStatus.Unauthorized,
                    oldPassword: HttpStatus.Unauthorized,
                    newPassword: HttpStatus.SeeOther,
                    removed: HttpStatus.NoContent,
                    removedAgain: HttpStatus.NotFound,
                    removedLogin: HttpStatus.Unauthorized,
                    lastAdmin: HttpStatus.Conflict,
                    users: [
                        {
                            userName: 'alice',
                            userRole: UserRole.Admin,
                        },
                    ],
                },
            );
        });
    });
    it('gives the files of a removed user to the first admin, not to a new user of that name', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            await postJson({
                testServer,
                headers: await logInBob({
                    testServer,
                    userRole: UserRole.Restricted,
                }),
                route: AppRoute.CreateFolder,
                body: {
                    name: 'Bob folder',
                },
            });
            await postJson({
                testServer,
                headers,
                route: AppRoute.RemoveUser,
                body: {
                    userName: 'bob',
                },
            });

            assert.deepEquals(
                {
                    trashed: await postJson({
                        testServer,
                        headers: await logInBob({
                            testServer,
                            userRole: UserRole.Restricted,
                        }),
                        route: AppRoute.Trash,
                        body: {
                            name: 'Bob folder',
                        },
                    }),
                    alicePaths: await testServer.fileRecords.listPathKeysOwnedBy('alice'),
                },
                {
                    trashed: HttpStatus.Forbidden,
                    alicePaths: [toPathKey('bob folder')],
                },
            );
        });
    });
    it('starts one update check at a time, and only with a launcher', async () => {
        await withTestServer(async (testServer) => {
            const headers = await logInAlice(testServer);
            async function checkForUpdates() {
                return await postJson({
                    testServer,
                    headers,
                    route: AppRoute.CheckForUpdates,
                    body: {},
                });
            }
            async function fetchStatus(): Promise<unknown> {
                return JSON.parse(
                    (
                        await fetchText({
                            testServer,
                            headers,
                            route: AppRoute.UpdateStatus,
                        })
                    ).body,
                );
            }
            const withoutLauncher = {
                check: await checkForUpdates(),
                answer: await fetchStatus(),
            };
            testServer.updateClient.handleMessage({
                runningVersion: 'v1.0.0',
                stage: UpdateStage.Failed,
                errorMessage: 'offline',
            });
            testServer.updateClient.handleMessage('something else');

            assert.deepEquals(
                {
                    withoutLauncher,
                    check: await checkForUpdates(),
                    checkAgain: await checkForUpdates(),
                    answer: await fetchStatus(),
                    commands: testServer.launcherCommands,
                },
                {
                    withoutLauncher: {
                        check: HttpStatus.Conflict,
                        answer: {},
                    },
                    check: HttpStatus.NoContent,
                    checkAgain: HttpStatus.NoContent,
                    answer: {
                        status: {
                            runningVersion: 'v1.0.0',
                            stage: UpdateStage.Checking,
                        },
                    },
                    commands: [
                        LauncherCommand.CheckForUpdates,
                    ],
                },
            );
        });
    });
    it('gives nobody who is logged out the admin routes', async () => {
        await withTestServer(async (testServer) => {
            await logInAlice(testServer);

            assert.deepEquals(
                {
                    usersPage: (
                        await fetch(
                            buildRouteUrl({
                                testServer,
                                route: AppRoute.SettingsUsers,
                            }),
                            {
                                headers: {
                                    accept: 'text/html',
                                },
                                redirect: 'manual',
                            },
                        )
                    ).status,
                    addUser: await postJson({
                        testServer,
                        headers: {},
                        route: AppRoute.AddUser,
                        body: {
                            userName: 'carol',
                            password: 'carol password',
                            userRole: UserRole.Admin,
                        },
                    }),
                },
                {
                    usersPage: HttpStatus.Found,
                    addUser: HttpStatus.Unauthorized,
                },
            );
        });
    });
    it('gives a user who is not an admin only their own settings', async () => {
        await withTestServer(async (testServer) => {
            await logInAlice(testServer);
            const headers = await logInBob({
                testServer,
                userRole: UserRole.Normal,
            });
            async function fetchStatus(route: AppRoute) {
                return (
                    await fetchText({
                        testServer,
                        headers,
                        route,
                    })
                ).status;
            }

            assert.deepEquals(
                {
                    settings: await fetchStatus(AppRoute.Settings),
                    generalPage: await fetchStatus(AppRoute.SettingsGeneral),
                    updateStatus: await fetchStatus(AppRoute.UpdateStatus),
                    checkForUpdates: await postJson({
                        testServer,
                        headers,
                        route: AppRoute.CheckForUpdates,
                        body: {},
                    }),
                    usersPage: await fetchStatus(AppRoute.SettingsUsers),
                    users: await fetchStatus(AppRoute.Users),
                    addUser: await postJson({
                        testServer,
                        headers,
                        route: AppRoute.AddUser,
                        body: {
                            userName: 'carol',
                            password: 'carol password',
                            userRole: UserRole.Admin,
                        },
                    }),
                    setUserRole: await postJson({
                        testServer,
                        headers,
                        route: AppRoute.SetUserRole,
                        body: {
                            userName: 'bob',
                            userRole: UserRole.Admin,
                        },
                    }),
                    setUserPassword: await postJson({
                        testServer,
                        headers,
                        route: AppRoute.SetUserPassword,
                        body: {
                            userName: 'alice',
                            password: 'stolen',
                        },
                    }),
                    removeUser: await postJson({
                        testServer,
                        headers,
                        route: AppRoute.RemoveUser,
                        body: {
                            userName: 'alice',
                        },
                    }),
                },
                {
                    settings: HttpStatus.Ok,
                    generalPage: HttpStatus.Forbidden,
                    updateStatus: HttpStatus.Forbidden,
                    checkForUpdates: HttpStatus.Forbidden,
                    usersPage: HttpStatus.Forbidden,
                    users: HttpStatus.Forbidden,
                    addUser: HttpStatus.Forbidden,
                    setUserRole: HttpStatus.Forbidden,
                    setUserPassword: HttpStatus.Forbidden,
                    removeUser: HttpStatus.Forbidden,
                },
            );
        });
    });
});
