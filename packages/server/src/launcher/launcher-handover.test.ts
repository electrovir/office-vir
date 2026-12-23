import {assert, assertWrap} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {text} from 'node:stream/consumers';
import {handOver, waitForSuccessor, waitToTakeOver} from './launcher-handover.js';

/** Imports for a script that runs in its own process. */
const scriptImports = `
    const {handOver, waitForSuccessor, waitToTakeOver} = await import('${join(import.meta.dirname, 'launcher-handover.ts')}');
    const {lockDataDir} = await import('${join(import.meta.dirname, '../server/data-dir-lock.ts')}');
    const {readDataDirLockHolder} = await import('office-vir');
    const {spawn} = await import('node:child_process');
`;

function buildScriptArgs(script: string) {
    return [
        '--import',
        'tsx',
        '--input-type=module',
        '--eval',
        `${scriptImports}${script}`,
    ];
}

/** Runs {@link waitToTakeOver} in its own process, which exits with 7 when it takes over. */
function startSuccessor(dataDir: string) {
    return spawn(
        process.execPath,
        buildScriptArgs(`process.exit((await waitToTakeOver('${dataDir}')) ? 7 : 0);`),
        {
            stdio: [
                'ignore',
                'inherit',
                'inherit',
                'ipc',
            ],
        },
    );
}

async function withDataDir(test: (dataDir: string) => Promise<void>) {
    const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-handover-'));
    try {
        await test(dataDir);
    } finally {
        await rm(dataDir, {
            recursive: true,
            force: true,
        });
    }
}

describe(waitToTakeOver.name, () => {
    it('takes over only when told to, once the older launcher is gone', async () => {
        await withDataDir(async (dataDir) => {
            const [
                toldExitCode,
                untoldExitCode,
            ] = await Promise.all(
                [
                    true,
                    false,
                ].map(async (isTold) => {
                    const successor = assertWrap.isDefined(
                        await waitForSuccessor(startSuccessor(dataDir)),
                    );
                    if (isTold) {
                        await handOver(successor);
                    }
                    const exited = once(successor, 'exit');
                    successor.disconnect();
                    await exited;
                    return successor.exitCode;
                }),
            );
            assert.deepEquals(
                {
                    toldExitCode,
                    untoldExitCode,
                },
                {
                    toldExitCode: 7,
                    untoldExitCode: 0,
                },
            );
        });
    });

    it('claims the data folder that the older launcher held until it exited', async () => {
        await withDataDir(async (dataDir) => {
            const successorArgs = buildScriptArgs(`
                await waitToTakeOver('${dataDir}');
                const holder = await readDataDirLockHolder('${dataDir}');
                process.stdout.write(holder === process.pid ? 'claimed' : 'not claimed');
                process.exit(0);
            `);
            const olderLauncher = spawn(
                process.execPath,
                buildScriptArgs(`
                    await lockDataDir('${dataDir}');
                    const successor = await waitForSuccessor(
                        spawn(process.execPath, ${JSON.stringify(successorArgs)}, {
                            stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
                        }),
                    );
                    await handOver(successor);
                    /** Gives a successor that doesn't wait for this process time to claim too early. */
                    setTimeout(() => process.exit(0), 500);
                `),
                {
                    stdio: [
                        'ignore',
                        'pipe',
                        'inherit',
                    ],
                },
            );
            /** The successor shares this output, so it ends once both have exited. */
            assert.strictEquals(await text(olderLauncher.stdout), 'claimed');
        });
    });
});
