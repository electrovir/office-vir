import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, open, readdir, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {launcherLogFileName} from 'office-vir';
import {rotateLauncherLog} from './launcher-log.js';

describe(rotateLauncherLog.name, () => {
    it('keeps one recent backup while the server continues writing through its original handle', async () => {
        const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-log-'));
        const path = join(dataDir, launcherLogFileName);
        const output = await open(path, 'a', 0o600);
        try {
            await output.write('starting');
            await rotateLauncherLog(dataDir);
            assert.strictEquals(await readFile(path, 'utf8'), 'starting');
            await output.truncate(6 * 1024 * 1024);
            await output.write('first');
            await rotateLauncherLog(dataDir);
            const backup = await readFile(`${path}.1`);
            assert.isTrue(backup.toString().endsWith('first'));
            assert.isFalse(backup.toString().startsWith('starting'));
            await output.truncate(backup.byteLength);
            await output.write('second');
            await rotateLauncherLog(dataDir);
            await output.write('running');
            assert.strictEquals(await readFile(path, 'utf8'), 'running');
            assert.isTrue((await readFile(`${path}.1`, 'utf8')).endsWith('second'));
            assert.isLengthExactly(await readdir(dataDir), 2);
        } finally {
            await output.close();
            await rm(dataDir, {
                recursive: true,
                force: true,
            });
        }
    });
});
