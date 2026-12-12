import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DataEntry} from '../file-paths.js';
import {ensureSecrets} from './secrets.js';

describe(ensureSecrets.name, () => {
    it('generates secrets once, readable only by their owner, and reuses them', async () => {
        const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-secrets-'));
        try {
            const first = await ensureSecrets(dataDir);
            const second = await ensureSecrets(dataDir);

            assert.deepEquals(
                {
                    secrets: second,
                    mode: (await stat(join(dataDir, DataEntry.Secrets))).mode & 0o777,
                },
                {
                    secrets: first,
                    mode: 0o600,
                },
            );
        } finally {
            await rm(dataDir, {
                recursive: true,
                force: true,
            });
        }
    });
});
