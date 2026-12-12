import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {execFile, spawn} from 'node:child_process';
import {once} from 'node:events';
import {access, chmod, mkdtemp, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {lockDataDir} from './data-dir-lock.js';

async function withScratchDir(test: (scratchDir: string) => Promise<void>) {
    const scratchDir = await mkdtemp(join(tmpdir(), 'office-vir-lock-'));
    try {
        await test(scratchDir);
    } finally {
        await rm(scratchDir, {
            recursive: true,
            force: true,
        });
    }
}

/**
 * Starts a process that tries to lock `dataDir`, prints whether it got the lock, and then holds it
 * until its stdin closes.
 */
async function startLockingProcess(dataDir: string) {
    const child = spawn(
        process.execPath,
        [
            '--import',
            'tsx',
            '--input-type=module',
            '--eval',
            `
                import {lockDataDir} from ${JSON.stringify(import.meta.resolve('./data-dir-lock.ts'))};
                try {
                    await lockDataDir(${JSON.stringify(dataDir)});
                    process.stdout.write('locked');
                } catch {
                    process.stdout.write('refused');
                }
                process.stdin.resume();
            `,
        ],
        {
            stdio: [
                'pipe',
                'pipe',
                'inherit',
            ],
        },
    );
    const [output] = await once(child.stdout, 'data');
    return {
        isLocked: String(output) === 'locked',
        async stop() {
            const exited = once(child, 'exit');
            child.stdin.end();
            await exited;
        },
    };
}

describe(lockDataDir.name, () => {
    it('refuses a data folder another running process holds', async () => {
        await withScratchDir(async (scratchDir) => {
            const holder = await startLockingProcess(scratchDir);
            try {
                assert.isTrue(holder.isLocked);
                await assert.throws(lockDataDir(scratchDir), {
                    matchMessage: 'Another office-vir (process',
                });
            } finally {
                await holder.stop();
            }
        });
    });
    it('accepts a data folder that this process or its parent holds', async () => {
        await withScratchDir(async (scratchDir) => {
            const lockPath = join(scratchDir, 'server.lock');
            await lockDataDir(scratchDir);
            await lockDataDir(scratchDir);
            assert.strictEquals(await readFile(lockPath, 'utf8'), `${process.pid}`);

            await writeFile(lockPath, `${process.ppid}`);
            await lockDataDir(scratchDir);
            assert.strictEquals(await readFile(lockPath, 'utf8'), `${process.ppid}`);
        });
    });
    it('closes an existing data folder to other users', async () => {
        await withScratchDir(async (scratchDir) => {
            await chmod(scratchDir, 0o755);
            await lockDataDir(scratchDir);

            assert.strictEquals((await stat(scratchDir)).mode & 0o777, 0o700);
        });
    });
    it('takes over a data folder whose holder stopped running', async () => {
        await withScratchDir(async (scratchDir) => {
            const lockPath = join(scratchDir, 'server.lock');
            const stoppedProcess = promisify(execFile)(process.execPath, [
                '-e',
                '',
            ]);
            await stoppedProcess;
            await writeFile(lockPath, `${stoppedProcess.child.pid}`);

            await lockDataDir(scratchDir);

            assert.strictEquals(await readFile(lockPath, 'utf8'), `${process.pid}`);
        });
    });
    it('takes over a lock that holds no pid', async () => {
        const lockContents = [
            '',
            'not a pid',
        ];
        const isTakenOver = await Promise.all(
            lockContents.map(async (contents) => {
                const scratchDir = await mkdtemp(join(tmpdir(), 'office-vir-lock-'));
                try {
                    await writeFile(join(scratchDir, 'server.lock'), contents);
                    await lockDataDir(scratchDir);
                    return (
                        (await readFile(join(scratchDir, 'server.lock'), 'utf8')) ===
                        `${process.pid}`
                    );
                } finally {
                    await rm(scratchDir, {
                        recursive: true,
                        force: true,
                    });
                }
            }),
        );

        assert.deepEquals(isTakenOver, [
            true,
            true,
        ]);
    });
    it('removes the lock when its holder exits', async () => {
        await withScratchDir(async (scratchDir) => {
            const holder = await startLockingProcess(scratchDir);
            await holder.stop();

            await assert.throws(access(join(scratchDir, 'server.lock')));
        });
    });
    it("gives a stopped holder's lock to only one of several processes started at once", async () => {
        await withScratchDir(async (scratchDir) => {
            const stoppedProcess = promisify(execFile)(process.execPath, [
                '-e',
                '',
            ]);
            await stoppedProcess;
            await writeFile(join(scratchDir, 'server.lock'), `${stoppedProcess.child.pid}`);
            const processes = await Promise.all(
                [
                    scratchDir,
                    scratchDir,
                    scratchDir,
                    scratchDir,
                ].map(startLockingProcess),
            );
            await Promise.all(processes.map((lockingProcess) => lockingProcess.stop()));

            assert.isLengthExactly(
                processes.filter((lockingProcess) => lockingProcess.isLocked),
                1,
            );
        });
    });
    it('gives the lock to only one of several processes started at once', async () => {
        await withScratchDir(async (scratchDir) => {
            const processes = await Promise.all(
                [
                    scratchDir,
                    scratchDir,
                    scratchDir,
                    scratchDir,
                ].map(startLockingProcess),
            );
            await Promise.all(processes.map((lockingProcess) => lockingProcess.stop()));

            assert.isLengthExactly(
                processes.filter((lockingProcess) => lockingProcess.isLocked),
                1,
            );
        });
    });
});
