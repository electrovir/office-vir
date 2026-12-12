import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildDataDirLockPath, isProcessRunning, readDataDirLockHolder} from './data-dir-lock.js';

describe(readDataDirLockHolder.name, () => {
    it('distinguishes a missing lock, a live owner, and a malformed lock', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'office-vir-lock-'));
        try {
            const missing = await readDataDirLockHolder(dir);
            const path = buildDataDirLockPath(dir);
            await writeFile(path, `${process.pid}\n`);
            const owner = await readDataDirLockHolder(dir);
            await writeFile(path, 'invalid');
            assert.deepEquals(
                {
                    missing,
                    owner,
                    invalid: await readDataDirLockHolder(dir),
                },
                {
                    missing: undefined,
                    owner: process.pid,
                    invalid: undefined,
                },
            );
        } finally {
            await rm(dir, {
                recursive: true,
                force: true,
            });
        }
    });
});

describe(isProcessRunning.name, () => {
    it('rejects process groups, invalid ids and absent processes', () => {
        assert.deepEquals(
            [
                0,
                -1,
                Number.NaN,
                2_147_483_647,
                process.pid,
            ].filter(isProcessRunning),
            [
                process.pid,
            ],
        );
    });
});
