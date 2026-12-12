import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isUserPassword, saveUser} from './users.js';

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
