import {assert} from '@augment-vir/assert';
import {awaitedForEach, wait} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {PGlite} from '@electric-sql/pglite';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {UserRole} from '../user-role.js';
import {toPathKey} from '../util/path-key.js';
import {createFileRecords} from './file-records.js';
import {
    addUser,
    backfillUserRoles,
    findSessionUser,
    getFirstAdminName,
    isUserPassword,
    listUsers,
    saveUser,
    setUserRole,
} from './users.js';

describe(isUserPassword.name, () => {
    it('matches only the latest password saved for a user', async () => {
        const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-users-'));
        try {
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'first password',
            });
            await saveUser({
                dataDir,
                userName: 'bob',
                password: 'bob password',
            });
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'second password',
            });

            const matches = await Promise.all(
                [
                    {
                        userName: 'alice',
                        password: 'second password',
                    },
                    {
                        userName: 'alice',
                        password: 'first password',
                    },
                    {
                        userName: 'alice',
                        password: '',
                    },
                    {
                        userName: 'bob',
                        password: 'bob password',
                    },
                    {
                        userName: 'carol',
                        password: 'bob password',
                    },
                ].map(async ({userName, password}) => {
                    return await isUserPassword({
                        dataDir,
                        userName,
                        password,
                    });
                }),
            );

            assert.deepEquals(matches, [
                true,
                false,
                false,
                true,
                false,
            ]);
        } finally {
            await rm(dataDir, {
                recursive: true,
                force: true,
            });
        }
    });
});

/** Runs `test` with a fresh data folder. */
async function withDataDir(test: (dataDir: string) => Promise<void>) {
    const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-users-'));
    try {
        await test(dataDir);
    } finally {
        await rm(dataDir, {
            recursive: true,
            force: true,
        });
    }
}

describe(backfillUserRoles.name, () => {
    it('makes the user saved longest ago the admin and the others normal', async () => {
        await withDataDir(async (dataDir) => {
            await writeFile(
                join(dataDir, 'users.json'),
                JSON.stringify({
                    alice: {
                        passwordHash: 'hash',
                        sessionsValidAfter: 2,
                    },
                    zoe: {
                        passwordHash: 'hash',
                        sessionsValidAfter: 1,
                    },
                }),
            );
            await backfillUserRoles(dataDir);

            assert.deepEquals(await listUsers(dataDir), [
                {
                    userName: 'alice',
                    userRole: UserRole.Normal,
                },
                {
                    userName: 'zoe',
                    userRole: UserRole.Admin,
                },
            ]);
        });
    });
});

describe(saveUser.name, () => {
    it('makes the first user an admin and later ones normal', async () => {
        await withDataDir(async (dataDir) => {
            await awaitedForEach(
                [
                    'zoe',
                    'alice',
                ],
                async (userName) => {
                    await saveUser({
                        dataDir,
                        userName,
                        password: `${userName} password`,
                    });
                },
            );

            assert.deepEquals(await listUsers(dataDir), [
                {
                    userName: 'alice',
                    userRole: UserRole.Normal,
                },
                {
                    userName: 'zoe',
                    userRole: UserRole.Admin,
                },
            ]);
        });
    });
    it('keeps the role of a user whose password it replaces', async () => {
        await withDataDir(async (dataDir) => {
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'alice password',
            });
            await addUser({
                dataDir,
                fileRecords: await createFileRecords(new PGlite()),
                userName: 'bob',
                password: 'bob password',
                userRole: UserRole.Restricted,
            });
            await awaitedForEach(
                [
                    'alice',
                    'bob',
                ],
                async (userName) => {
                    await saveUser({
                        dataDir,
                        userName,
                        password: 'new password',
                    });
                },
            );

            assert.deepEquals(await listUsers(dataDir), [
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
    });
    it('refuses a new name that starts or ends with a space or is only digits', async () => {
        await withDataDir(async (dataDir) => {
            await awaitedForEach(
                [
                    'alice ',
                    '7',
                ],
                async (userName) => {
                    await assert.throws(
                        saveUser({
                            dataDir,
                            userName,
                            password: 'some password',
                        }),
                    );
                },
            );
            assert.deepEquals(await listUsers(dataDir), []);
        });
    });
});

describe(addUser.name, () => {
    it('does not give a new user the files of an old one with the same name', async () => {
        await withDataDir(async (dataDir) => {
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'alice password',
            });
            const fileRecords = await createFileRecords(new PGlite());
            await fileRecords.record({
                path: 'notes.md',
                userName: 'bob',
            });
            await addUser({
                dataDir,
                fileRecords,
                userName: 'bob',
                password: 'bob password',
                userRole: UserRole.Restricted,
            });

            assert.deepEquals(
                {
                    alice: await fileRecords.listPathKeysOwnedBy('alice'),
                    bob: await fileRecords.listPathKeysOwnedBy('bob'),
                },
                {
                    alice: [toPathKey('notes.md')],
                    bob: [],
                },
            );
        });
    });
});

describe(getFirstAdminName.name, () => {
    it('gives the admin added first, until they stop being one', async () => {
        await withDataDir(async (dataDir) => {
            await saveUser({
                dataDir,
                userName: 'zoe',
                password: 'zoe password',
            });
            await addUser({
                dataDir,
                fileRecords: await createFileRecords(new PGlite()),
                userName: 'alice',
                password: 'alice password',
                userRole: UserRole.Admin,
            });
            /** A later password must not make its user any newer. */
            await saveUser({
                dataDir,
                userName: 'zoe',
                password: 'new password',
            });
            const before = await getFirstAdminName(dataDir);
            await setUserRole({
                dataDir,
                userName: 'zoe',
                userRole: UserRole.Normal,
            });

            assert.deepEquals(
                {
                    before,
                    after: await getFirstAdminName(dataDir),
                },
                {
                    before: 'zoe',
                    after: 'alice',
                },
            );
        });
    });
});

describe(setUserRole.name, () => {
    it('keeps the sessions of a user who already has the role', async () => {
        await withDataDir(async (dataDir) => {
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'alice password',
            });
            const sessionStartedAt = Date.now();
            await wait({
                milliseconds: 2,
            });
            await setUserRole({
                dataDir,
                userName: 'alice',
                userRole: UserRole.Admin,
            });

            assert.deepEquals(
                await findSessionUser({
                    dataDir,
                    userName: 'alice',
                    sessionStartedAt,
                }),
                {
                    userName: 'alice',
                    userRole: UserRole.Admin,
                },
            );
        });
    });
    it('ends the sessions of the user it changes', async () => {
        await withDataDir(async (dataDir) => {
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'alice password',
            });
            await addUser({
                dataDir,
                fileRecords: await createFileRecords(new PGlite()),
                userName: 'bob',
                password: 'bob password',
                userRole: UserRole.Normal,
            });
            const sessionStartedAt = Date.now();
            function findBob() {
                return findSessionUser({
                    dataDir,
                    userName: 'bob',
                    sessionStartedAt,
                });
            }
            const before = await findBob();
            await wait({
                milliseconds: 2,
            });
            await setUserRole({
                dataDir,
                userName: 'bob',
                userRole: UserRole.Restricted,
            });

            assert.deepEquals(
                {
                    before,
                    after: await findBob(),
                },
                {
                    before: {
                        userName: 'bob',
                        userRole: UserRole.Normal,
                    },
                    after: undefined,
                },
            );
        });
    });
    it('keeps one admin even when two are demoted at once', async () => {
        await withDataDir(async (dataDir) => {
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'alice password',
            });
            await addUser({
                dataDir,
                fileRecords: await createFileRecords(new PGlite()),
                userName: 'bob',
                password: 'bob password',
                userRole: UserRole.Admin,
            });

            const results = await Promise.allSettled(
                [
                    'alice',
                    'bob',
                ].map(async (userName) => {
                    await setUserRole({
                        dataDir,
                        userName,
                        userRole: UserRole.Normal,
                    });
                }),
            );

            assert.deepEquals(
                {
                    results: results.map(({status}) => status),
                    users: await listUsers(dataDir),
                },
                {
                    results: [
                        'fulfilled',
                        'rejected',
                    ],
                    users: [
                        {
                            userName: 'alice',
                            userRole: UserRole.Normal,
                        },
                        {
                            userName: 'bob',
                            userRole: UserRole.Admin,
                        },
                    ],
                },
            );
        });
    });
});
