import {assert, assertWrap, waitUntil} from '@augment-vir/assert';
import {type PartialWithUndefined, selectFrom} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {type ChildProcess, spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {assertWrapValidShape, checkValidShape} from 'object-shape-tester';
import {getOfficeVirUpdateConfig} from 'office-vir';
import {
    getStoreDir,
    getVersionDir,
    readLocalVersionStatus,
    type ReleaseVersion,
    toReleaseVersion,
    type UpdateConfig,
} from 'update-vir';
import {buildUrl} from 'url-vir';
import {UpdateStage, updateStages, type UpdateStatus, updateStatusShape} from '../updates-api.js';
import {LauncherCommand, LauncherQuestion, ServerStart} from './launcher-ipc.js';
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
            process.on('message', () => process.send({hasOpenDocuments: false}));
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
        updateConfig: UpdateConfig & {versionsDir: string};
        /** Every newer launcher that was started. */
        successors: ReadonlyArray<ChildProcess>;
        /** Whether the launcher ended its process. */
        hasExited: () => boolean;
        /** How many requests the fake forge got. */
        countForgeRequests: () => number;
    }) => Promise<void>,
    {
        httpsCertPath,
        latestVersion,
        successorScript = 'process.exit(1);',
    }: Readonly<
        PartialWithUndefined<{
            httpsCertPath: string;
            /** The newest release on the fake forge, which has nothing to download. */
            latestVersion: ReleaseVersion;
            /** What a newer version's launcher runs. It fails to start by default. */
            successorScript: string;
        }>
    > = {},
) {
    const forgeRequests: true[] = [];
    const forge = createServer((request, response) => {
        forgeRequests.push(true);
        response.end(
            JSON.stringify({
                tag_name: latestVersion,
                assets: [],
            }),
        );
    });
    await new Promise<void>((resolve) => forge.listen(0, '127.0.0.1', resolve));
    const versionsDir = await mkdtemp(join(tmpdir(), 'office-vir-launcher-'));
    const officeVirConfig = getOfficeVirUpdateConfig();
    const updateConfig = {
        ...officeVirConfig,
        forge: {
            ...officeVirConfig.forge,
            serverUrl: buildUrl('http://127.0.0.1', {
                port: assertWrap.isNotString(assertWrap.isDefined(forge.address())).port,
            }).origin,
        },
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
    const successors: ChildProcess[] = [];
    const exits: true[] = [];
    function forkScript(script: string) {
        return spawn(
            process.execPath,
            [
                '--eval',
                script,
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
    }
    const launcher = createLauncher({
        options: {
            port: 0,
            dataDir: versionsDir,
            httpsCertPath,
        },
        updateConfig,
        forkVersion(version) {
            return forkScript(
                assertWrap.isDefined(
                    serverScripts[version],
                    `The test gave no server for ${version}.`,
                ),
            );
        },
        forkLauncher() {
            const successor = forkScript(successorScript);
            successors.push(successor);
            return successor;
        },
        exit() {
            exits.push(true);
        },
    });
    try {
        await test({
            launcher,
            updateConfig,
            successors,
            hasExited() {
                return !!exits.length;
            },
            countForgeRequests() {
                return forgeRequests.length;
            },
        });
    } finally {
        await launcher.stop();
        forge.close();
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
            {
                httpsCertPath: join(tmpdir(), 'office-vir-missing.crt'),
            },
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

    /**
     * Exits with 7 once it is told to take over and the older launcher is gone. The messages are
     * spelled out because launchers that are already released send and expect exactly these.
     */
    const readySuccessorScript = `process.on('message', (message) => {
        if (message === 'take-over') {
            process.once('disconnect', () => process.exit(7));
        }
    });
    process.send('ready');`;

    it("hands over to the newer version's launcher", async () => {
        await withLauncher(
            {
                [olderVersion]: `process.on('message', () => process.send({hasOpenDocuments: false}));
                process.send(${JSON.stringify({
                    serverStart: ServerStart.Serving,
                })});`,
            },
            async ({launcher, updateConfig, successors, hasExited}) => {
                await writeFile(
                    join(updateConfig.versionsDir, 'active.json'),
                    JSON.stringify({
                        active: olderVersion,
                        pending: newerVersion,
                    }),
                );
                await launcher.start();
                await launcher.maintain();
                /** Would start a server beside the newer launcher's. */
                await launcher.maintain();
                const successor = assertWrap.isDefined(successors[0]);
                if (successor.exitCode == undefined) {
                    await once(successor, 'exit');
                }

                assert.deepEquals(
                    {
                        hasExited: hasExited(),
                        successorExitCode: successor.exitCode,
                        lastServer: launcher.findServer()?.version,
                        isServerConnected: launcher.findServer()?.child.connected,
                        active: (
                            await readLocalVersionStatus({
                                config: updateConfig,
                            })
                        )?.active,
                    },
                    {
                        hasExited: true,
                        successorExitCode: 7,
                        lastServer: olderVersion,
                        isServerConnected: false,
                        active: newerVersion,
                    },
                );
            },
            {
                successorScript: readySuccessorScript,
            },
        );
    });

    it('keeps running when a document is opened while the newer launcher starts', async () => {
        await withLauncher(
            {
                [olderVersion]: `process.once('message', () => {
                    process.send({hasOpenDocuments: false});
                    process.on('message', () => process.send({hasOpenDocuments: true}));
                });
                process.send(${JSON.stringify({
                    serverStart: ServerStart.Serving,
                })});`,
            },
            async ({launcher, updateConfig, successors, hasExited}) => {
                const activeVersions = {
                    active: olderVersion,
                    pending: newerVersion,
                };
                await writeFile(
                    join(updateConfig.versionsDir, 'active.json'),
                    JSON.stringify(activeVersions),
                );
                await launcher.start();
                await launcher.maintain();

                assert.deepEquals(
                    {
                        hasExited: hasExited(),
                        isServerConnected: launcher.findServer()?.child.connected,
                        isSuccessorConnected: successors[0]?.connected,
                        versions: await readLocalVersionStatus({
                            config: updateConfig,
                        }),
                    },
                    {
                        hasExited: false,
                        isServerConnected: true,
                        isSuccessorConnected: false,
                        versions: activeVersions,
                    },
                );
            },
            {
                successorScript: readySuccessorScript,
            },
        );
    });

    it("doesn't hand over once it is stopped", async () => {
        await withLauncher(
            {
                [olderVersion]: `process.on('message', () => process.send({hasOpenDocuments: false}));
                process.on('SIGTERM', () => setTimeout(() => process.exit(0), 500));
                process.send(${JSON.stringify({
                    serverStart: ServerStart.Serving,
                })});`,
            },
            async ({launcher, updateConfig, successors, hasExited}) => {
                await writeFile(
                    join(updateConfig.versionsDir, 'active.json'),
                    JSON.stringify({
                        active: olderVersion,
                        pending: newerVersion,
                    }),
                );
                await launcher.start();
                /** Watched from the start, since it rejects while `stop` is still awaited. */
                const switchRejection = assert.throws(launcher.maintain(), {
                    matchMessage: 'was stopped',
                });
                await waitUntil.isTrue(
                    () => !!launcher.findServer()?.isStopping,
                    {
                        interval: {
                            milliseconds: 10,
                        },
                        timeout: {
                            seconds: 10,
                        },
                    },
                    'The older server was not stopped.',
                );
                await launcher.stop();
                await switchRejection;
                const successor = assertWrap.isDefined(successors[0]);
                await waitUntil.isTrue(
                    () => successor.exitCode != undefined,
                    {
                        interval: {
                            milliseconds: 10,
                        },
                        timeout: {
                            seconds: 10,
                        },
                    },
                    'The newer launcher kept running.',
                );

                assert.deepEquals(
                    {
                        hasExited: hasExited(),
                        successorExitCode: successor.exitCode,
                    },
                    {
                        hasExited: false,
                        successorExitCode: 0,
                    },
                );
            },
            {
                successorScript: readySuccessorScript,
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

    /**
     * Starts a server that asks for an update check, and gives the status that the check ends with
     * and every stage it went through.
     */
    async function checkFromServer({
        latestVersion,
        activeVersions,
    }: Readonly<{latestVersion: ReleaseVersion; activeVersions: object}>) {
        const results: (Omit<UpdateStatus, 'checkedAt'> & {isDated: boolean})[] = [];
        const stages: UpdateStage[] = [];
        await withLauncher(
            {
                [newerVersion]: `process.on('message', (message) => process.send(message));
                process.send(${JSON.stringify({
                    serverStart: ServerStart.Serving,
                })});
                process.send('${LauncherCommand.CheckForUpdates}');`,
            },
            async ({launcher, updateConfig}) => {
                await writeFile(
                    join(updateConfig.versionsDir, 'active.json'),
                    JSON.stringify(activeVersions),
                );
                await launcher.start();
                launcher.findServer()?.child.on('message', (message) => {
                    if (!checkValidShape(message, updateStatusShape)) {
                        return;
                    }
                    /** A status is also sent again once the server serves. */
                    if (stages.at(-1) !== message.stage) {
                        stages.push(message.stage);
                    }
                    if (!updateStages[message.stage].isInProgress) {
                        const {checkedAt, ...result} = message;
                        results.push({
                            ...result,
                            isDated: !!checkedAt,
                        });
                    }
                });
                await waitUntil.isTrue(
                    () => !!results.length,
                    {
                        interval: {
                            milliseconds: 10,
                        },
                        timeout: {
                            seconds: 10,
                        },
                    },
                    'The launcher reported no result.',
                );
            },
            {
                latestVersion,
            },
        );
        return {
            ...results[0],
            stages,
        };
    }

    it('checks for updates when its server asks, and reports the result', async () => {
        const unavailableVersion = toReleaseVersion('v1.0.2');
        const expected = {
            runningVersion: newerVersion,
            latestVersion: unavailableVersion,
            isDated: true,
        };
        assert.deepEquals(
            {
                upToDate: await checkFromServer({
                    latestVersion: newerVersion,
                    activeVersions: {
                        active: newerVersion,
                    },
                }),
                rejected: await checkFromServer({
                    latestVersion: unavailableVersion,
                    activeVersions: {
                        active: newerVersion,
                        rejected: unavailableVersion,
                    },
                }),
                ready: await checkFromServer({
                    latestVersion: unavailableVersion,
                    activeVersions: {
                        active: newerVersion,
                        pending: unavailableVersion,
                    },
                }),
                failedDownload: await checkFromServer({
                    latestVersion: unavailableVersion,
                    activeVersions: {
                        active: newerVersion,
                    },
                }),
            },
            {
                upToDate: {
                    ...expected,
                    latestVersion: newerVersion,
                    stage: UpdateStage.UpToDate,
                    stages: [
                        UpdateStage.Checking,
                        UpdateStage.UpToDate,
                    ],
                },
                rejected: {
                    ...expected,
                    stage: UpdateStage.Rejected,
                    stages: [
                        UpdateStage.Checking,
                        UpdateStage.Rejected,
                    ],
                },
                ready: {
                    ...expected,
                    stage: UpdateStage.Ready,
                    stages: [
                        UpdateStage.Checking,
                        UpdateStage.Ready,
                    ],
                },
                failedDownload: {
                    ...expected,
                    stage: UpdateStage.Failed,
                    stages: [
                        UpdateStage.Checking,
                        UpdateStage.Downloading,
                        UpdateStage.Failed,
                    ],
                    errorMessage: `office-vir ${unavailableVersion} has no update-vir-manifest.json asset.`,
                },
            },
        );
    });

    it('reports a downloaded version as running once it is swapped in', async () => {
        await withLauncher(
            {
                [olderVersion]: `process.send(${JSON.stringify({
                    serverStart: ServerStart.Serving,
                })});
                process.on('message', (message) => {
                    if (message === '${LauncherQuestion.HasOpenDocuments}') {
                        process.send({hasOpenDocuments: false});
                    }
                });`,
                [newerVersion]: `process.once('message', (message) => process.send(message));
                process.send(${JSON.stringify({
                    serverStart: ServerStart.Serving,
                })});`,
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
                await launcher.installLatestVersion();
                await launcher.maintain();
                const [message] = await once(
                    assertWrap.isDefined(launcher.findServer()).child,
                    'message',
                );
                assert.deepEquals(
                    selectFrom(assertWrapValidShape(message, updateStatusShape), {
                        runningVersion: true,
                        stage: true,
                    }),
                    {
                        runningVersion: newerVersion,
                        stage: UpdateStage.UpToDate,
                    },
                );
            },
            {
                latestVersion: newerVersion,
            },
        );
    });

    it('reports a downloaded version as rejected when it fails to start', async () => {
        await withLauncher(
            {
                [olderVersion]: `process.on('message', (message) => {
                    if (message === '${LauncherQuestion.HasOpenDocuments}') {
                        process.send({hasOpenDocuments: false});
                    } else if (message.stage === '${UpdateStage.Rejected}') {
                        process.send(message);
                    }
                });
                process.send(${JSON.stringify({
                    serverStart: ServerStart.Serving,
                })});`,
                [newerVersion]: fakeServerScripts[ServerStart.Failed],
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
                await launcher.installLatestVersion();
                await launcher.maintain();
                const [message] = await once(
                    assertWrap.isDefined(launcher.findServer()).child,
                    'message',
                );
                assert.deepEquals(
                    selectFrom(assertWrapValidShape(message, updateStatusShape), {
                        runningVersion: true,
                        stage: true,
                    }),
                    {
                        runningVersion: olderVersion,
                        stage: UpdateStage.Rejected,
                    },
                );
            },
            {
                latestVersion: newerVersion,
            },
        );
    });

    it('skips a check for updates while another one runs', async () => {
        await withLauncher(
            {},
            async ({launcher, updateConfig, countForgeRequests}) => {
                await writeFile(
                    join(updateConfig.versionsDir, 'active.json'),
                    JSON.stringify({
                        active: newerVersion,
                    }),
                );
                await Promise.all([
                    launcher.installLatestVersion(),
                    launcher.installLatestVersion(),
                ]);
                assert.strictEquals(countForgeRequests(), 1);
            },
            {
                latestVersion: newerVersion,
            },
        );
    });
});
