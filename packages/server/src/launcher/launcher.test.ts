import {assert, assertWrap, waitUntil} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {spawn} from 'node:child_process';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getOfficeVirUpdateConfig} from 'office-vir';
import {
    getStoreDir,
    getVersionDir,
    readLocalVersionStatus,
    type ReleaseVersion,
    toReleaseVersion,
} from 'update-vir';
import {LauncherQuestion, ServerStart} from './launcher-ipc.js';
import {createLauncher} from './launcher.js';

const olderVersion = toReleaseVersion('v1.0.0');
const newerVersion = toReleaseVersion('v1.0.1');

/** What each fake server does when it starts. A failed start is a server that exits. */
const fakeServerScripts: Readonly<Record<ServerStart, string>> = {
    [ServerStart.Serving]: `process.send(${JSON.stringify({
        serverStart: ServerStart.Serving,
    })});
    process.once('message', (question) => {
        if (question === '${LauncherQuestion.HasOpenDocuments}') {
            process.send({hasOpenDocuments: true});
            process.once('message', () => process.send({hasOpenDocuments: false}));
        }
    });`,
    [ServerStart.PortInUse]: `process.send(${JSON.stringify({
        serverStart: ServerStart.PortInUse,
    })});`,
    [ServerStart.Failed]: 'process.exit(1);',
};

/** A fake server that never reports how its start went. */
const startingServerScript = 'setInterval(() => {}, 1000);';

/**
 * Creates a launcher whose installed versions live in a scratch folder, with `newerVersion` active
 * and `olderVersion` before it. Each version's server is a fake that runs its `serverScripts`
 * script.
 */
async function withLauncher(
    serverScripts: Readonly<Partial<Record<ReleaseVersion, string>>>,
    test: (params: {
        launcher: ReturnType<typeof createLauncher>;
        updateConfig: ReturnType<typeof getOfficeVirUpdateConfig> & {versionsDir: string};
    }) => Promise<void>,
    httpsCertPath?: string,
) {
    const versionsDir = await mkdtemp(join(tmpdir(), 'office-vir-launcher-'));
    const updateConfig = {
        ...getOfficeVirUpdateConfig(),
        versionsDir,
    };
    await Promise.all(
        [
            getStoreDir(updateConfig),
            ...[
                olderVersion,
                newerVersion,
            ].map((version) => {
                return getVersionDir({
                    config: updateConfig,
                    version,
                });
            }),
        ].map(async (dir) => {
            await mkdir(dir);
        }),
    );
    await writeFile(
        join(versionsDir, 'active.json'),
        JSON.stringify({
            active: newerVersion,
            previous: olderVersion,
        }),
    );
    const launcher = createLauncher({
        options: {
            port: 0,
            dataDir: versionsDir,
            httpsCertPath,
        },
        updateConfig,
        forkVersion(version) {
            return spawn(
                process.execPath,
                [
                    '--eval',
                    assertWrap.isDefined(
                        serverScripts[version],
                        `The test gave no server for ${version}.`,
                    ),
                ],
                {
                    stdio: [
                        'ignore',
                        'inherit',
                        'inherit',
                        'ipc',
                    ],
                },
            );
        },
    });
    try {
        await test({
            launcher,
            updateConfig,
        });
    } finally {
        await launcher.stop();
        await rm(versionsDir, {
            recursive: true,
            force: true,
        });
    }
}

describe(createLauncher.name, () => {
    it('rolls back to the version before one that fails to start', async () => {
        await withLauncher(
            {
                [olderVersion]: fakeServerScripts[ServerStart.Serving],
                [newerVersion]: fakeServerScripts[ServerStart.Failed],
            },
            async ({launcher, updateConfig}) => {
                await launcher.start();

                assert.deepEquals(
                    {
                        running: launcher.findServer()?.version,
                        versions: await readLocalVersionStatus({
                            config: updateConfig,
                        }),
                    },
                    {
                        running: olderVersion,
                        versions: {
                            active: olderVersion,
                            rejected: newerVersion,
                        },
                    },
                );
            },
        );
    });

    it("keeps a version whose HTTPS certificate can't be read", async () => {
        await withLauncher(
            {
                [newerVersion]: fakeServerScripts[ServerStart.Failed],
            },
            async ({launcher, updateConfig}) => {
                await assert.throws(launcher.start(), {
                    matchMessage: 'missing.crt',
                });

                assert.deepEquals(
                    await readLocalVersionStatus({
                        config: updateConfig,
                    }),
                    {
                        active: newerVersion,
                        previous: olderVersion,
                    },
                );
            },
            join(tmpdir(), 'office-vir-missing.crt'),
        );
    });

    it('keeps a version that only found its port in use', async () => {
        await withLauncher(
            {
                [olderVersion]: fakeServerScripts[ServerStart.Serving],
                [newerVersion]: fakeServerScripts[ServerStart.PortInUse],
            },
            async ({launcher, updateConfig}) => {
                await assert.throws(launcher.start(), {
                    matchMessage: 'in use by another program',
                });

                assert.deepEquals(
                    await readLocalVersionStatus({
                        config: updateConfig,
                    }),
                    {
                        active: newerVersion,
                        previous: olderVersion,
                    },
                );
            },
        );
    });

    it('keeps the running server until the last document closes, then switches versions', async () => {
        await withLauncher(
            {
                [olderVersion]: fakeServerScripts[ServerStart.Serving],
                [newerVersion]: fakeServerScripts[ServerStart.Serving],
            },
            async ({launcher, updateConfig}) => {
                await writeFile(
                    join(updateConfig.versionsDir, 'active.json'),
                    JSON.stringify({
                        active: olderVersion,
                        pending: newerVersion,
                    }),
                );
                await launcher.start();
                const original = assertWrap.isDefined(launcher.findServer());
                await launcher.maintain();
                assert.strictEquals(launcher.findServer(), original);

                await launcher.maintain();
                assert.deepEquals(
                    {
                        running: launcher.findServer()?.version,
                        previousStopped: !original.child.connected,
                        versions: await readLocalVersionStatus({
                            config: updateConfig,
                        }),
                    },
                    {
                        running: newerVersion,
                        previousStopped: true,
                        versions: {
                            active: newerVersion,
                            previous: olderVersion,
                        },
                    },
                );
            },
        );
    });

    it('stops a server that is still starting, without rolling its version back', async () => {
        await withLauncher(
            {
                [newerVersion]: startingServerScript,
            },
            async ({launcher, updateConfig}) => {
                /** Watched from the start, since it rejects while `stop` is still awaited. */
                const startRejection = assert.throws(launcher.start(), {
                    matchMessage: 'was stopped',
                });
                await waitUntil.isTrue(
                    () => !!launcher.findServer(),
                    {
                        interval: {
                            milliseconds: 10,
                        },
                    },
                    'No server was started.',
                );
                const starting = assertWrap.isDefined(launcher.findServer());
                await launcher.stop();
                await startRejection;

                assert.deepEquals(
                    {
                        isConnected: starting.child.connected,
                        versions: await readLocalVersionStatus({
                            config: updateConfig,
                        }),
                    },
                    {
                        isConnected: false,
                        versions: {
                            active: newerVersion,
                            previous: olderVersion,
                        },
                    },
                );
            },
        );
    });

    it('restarts a server that crashes', async () => {
        await withLauncher(
            {
                [olderVersion]: fakeServerScripts[ServerStart.Serving],
                [newerVersion]: fakeServerScripts[ServerStart.Serving],
            },
            async ({launcher}) => {
                await launcher.start();
                const crashed = launcher.findServer();
                crashed?.child.kill('SIGKILL');

                await waitUntil.isTrue(
                    () => {
                        const server = launcher.findServer();
                        return !!server && server !== crashed && server.child.connected;
                    },
                    {
                        interval: {
                            milliseconds: 50,
                        },
                        timeout: {
                            seconds: 10,
                        },
                    },
                    'The crashed server was not restarted.',
                );
                assert.strictEquals(launcher.findServer()?.version, newerVersion);
            },
        );
    });
});
