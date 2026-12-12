import {assertWrap, waitUntil} from '@augment-vir/assert';
import {extractErrorMessage, log, type MaybePromise} from '@augment-vir/common';
import {convertDuration} from 'date-vir';
import {type ChildProcess} from 'node:child_process';
import {once} from 'node:events';
import {checkValidShape} from 'object-shape-tester';
import {type ServerOptions, serverStartTimeout} from 'office-vir';
import {
    activateVersion,
    fetchLatestPublishedVersion,
    getVersionDir,
    installVersion,
    markVersionRunning,
    readLocalVersionStatus,
    rejectVersion,
    type ReleaseVersion,
    removeUnusedVersions,
    shouldInstallVersion,
    type UpdateConfig,
} from 'update-vir';
import {lockDir} from '../server/data-dir-lock.js';
import {readHttpsCertificate} from '../server/https-certificate.js';
import {
    LauncherQuestion,
    openDocumentsAnswerShape,
    ServerStart,
    serverStartShape,
} from './launcher-ipc.js';

/** One version's server process, as the launcher runs it. */
export type RunningServer = {
    version: ReleaseVersion;
    child: ChildProcess;
    /** Set before the launcher stops the server itself, so its exit isn't treated as a crash. */
    isStopping: boolean;
};

function hasExited(child: Readonly<ChildProcess>) {
    return child.exitCode != undefined || child.signalCode != undefined;
}

/** Stops `server`, forcefully when it doesn't stop on its own. */
async function stopServer(server: RunningServer) {
    server.isStopping = true;
    if (hasExited(server.child)) {
        return;
    }
    const exited = once(server.child, 'exit');
    server.child.kill('SIGTERM');
    try {
        await waitUntil.isTrue(
            () => hasExited(server.child),
            {
                interval: {
                    milliseconds: 200,
                },
                timeout: {
                    seconds: 30,
                },
            },
            `office-vir ${server.version} didn't stop.`,
        );
    } catch {
        server.child.kill('SIGKILL');
    }
    await exited;
}

/**
 * The {@link ServerStart} that `server` reports, or `Failed` when it exits or runs out of time
 * first.
 */
async function waitForStart(server: Readonly<RunningServer>) {
    const signal = AbortSignal.timeout(
        convertDuration(serverStartTimeout, {
            milliseconds: true,
        }).milliseconds,
    );
    try {
        const [message] = await Promise.race([
            once(server.child, 'message', {
                signal,
            }),
            once(server.child, 'exit', {
                signal,
            }).then(() => {
                return [
                    undefined,
                ];
            }),
        ]);
        return checkValidShape(message, serverStartShape)
            ? message.serverStart
            : ServerStart.Failed;
    } catch {
        return ServerStart.Failed;
    }
}

/** Assumes documents are open when the server doesn't answer, so a busy server isn't stopped. */
async function hasOpenDocuments(server: Readonly<RunningServer>) {
    const answer = once(server.child, 'message', {
        signal: AbortSignal.timeout(
            convertDuration(
                {
                    seconds: 10,
                },
                {
                    milliseconds: true,
                },
            ).milliseconds,
        ),
    });
    server.child.send(LauncherQuestion.HasOpenDocuments);
    try {
        const [message] = await answer;
        return !checkValidShape(message, openDocumentsAnswerShape) || message.hasOpenDocuments;
    } catch {
        return true;
    }
}

/**
 * Runs the active installed version's server, rolls back a version that fails to start, restarts a
 * server that crashes, and swaps in a pending version once no document is open. `forkVersion`
 * starts a version's server process with an IPC channel.
 */
export function createLauncher({
    options,
    updateConfig,
    forkVersion,
}: Readonly<{
    options: Readonly<ServerOptions>;
    updateConfig: UpdateConfig;
    forkVersion: (version: ReleaseVersion) => ChildProcess;
}>) {
    const launcherState: {
        server: RunningServer | undefined;
        /** Set while a version is being started or swapped in, or a crashed server restarted. */
        isBusy: boolean;
        /** Set for good by `stop`, so nothing starts another server afterward. */
        isStopped: boolean;
    } = {
        server: undefined,
        isBusy: false,
        isStopped: false,
    };

    function assertNotStopped() {
        if (launcherState.isStopped) {
            throw new Error('office-vir was stopped while a server was starting.');
        }
    }

    function forkServer(version: ReleaseVersion) {
        const server: RunningServer = {
            version,
            child: forkVersion(version),
            isStopping: false,
        };
        server.child.once('exit', async (code, signal) => {
            if (server.isStopping || launcherState.server !== server || launcherState.isBusy) {
                return;
            }
            log.error(`office-vir ${version} exited with ${signal || code}. Restarting it.`);
            try {
                await runExclusively(startActiveVersion);
            } catch (error) {
                /** The next maintenance pass tries again. */
                log.warning(extractErrorMessage(error));
            }
        });
        return server;
    }

    /** What the launcher does once a version's server reports its {@link ServerStart}. */
    const startOutcomes: Readonly<
        Record<ServerStart, (server: Readonly<RunningServer>) => MaybePromise<void>>
    > = {
        [ServerStart.Serving](server) {
            log.success(`office-vir ${server.version} is serving on port ${options.port}.`);
        },
        async [ServerStart.PortInUse](server) {
            await stopServer(server);
            throw new Error(
                `office-vir ${server.version} can't start: port ${options.port} is in use by another program.`,
            );
        },
        async [ServerStart.Failed](server) {
            await stopServer(server);
            log.error(`office-vir ${server.version} failed to start. Rolling back.`);
            await rejectVersion({
                config: updateConfig,
                version: server.version,
            });
            await startActiveVersion();
        },
    };

    /**
     * Starts the active version as `launcherState.server`, rejecting it and starting the version
     * before it whenever it fails to start. Throws once no version is left to fall back to, when
     * the port is taken or the HTTPS certificate can't be read, or when the launcher is stopped
     * meanwhile.
     */
    async function startActiveVersion() {
        const version = assertWrap.isDefined(
            await readLocalVersionStatus({
                config: updateConfig,
            }),
            'No office-vir version is installed. Run `npx office-vir`.',
        ).active;
        if (options.httpsCertPath) {
            /**
             * A certificate that can't be read stops every version's server alike, so it is caught
             * here, where it doesn't count against this version.
             */
            await readHttpsCertificate(options.httpsCertPath);
        }
        /**
         * Every server of one installed version shares the `DoctRenderer.config` in it, so a second
         * launcher is refused here, where it doesn't count against this version. The server finds
         * its parent holding the claim.
         */
        await lockDir(
            getVersionDir({
                config: updateConfig,
                version,
            }),
        );
        log.info(`Starting office-vir ${version}.`);
        await markVersionRunning({
            config: updateConfig,
            version,
        });
        assertNotStopped();
        const server = forkServer(version);
        launcherState.server = server;
        const serverStart = await waitForStart(server);
        /** A server that `stop` stopped mid-start looks like one that failed to start. */
        assertNotStopped();
        await startOutcomes[serverStart](server);
    }

    /** Skips `callback` while another one runs, so swaps and restarts never overlap. */
    async function runExclusively(callback: () => Promise<void>) {
        if (launcherState.isBusy || launcherState.isStopped) {
            return;
        }
        launcherState.isBusy = true;
        try {
            await callback();
        } finally {
            launcherState.isBusy = false;
        }
    }

    /**
     * Restarts a server that exited, or else switches to the pending version once no document is
     * open.
     */
    async function maintainServer() {
        const server = launcherState.server;
        /** The exit handler skips restarting a server that exits while a swap or restart runs. */
        if (!server || hasExited(server.child)) {
            await startActiveVersion();
            return;
        }
        const pending = (
            await readLocalVersionStatus({
                config: updateConfig,
            })
        )?.pending;
        if (!pending || (await hasOpenDocuments(server))) {
            return;
        }
        log.info(`Switching to office-vir ${pending}.`);
        /**
         * Activated first, so a failure leaves the running server alone. Its running mark keeps its
         * files.
         */
        await activateVersion({
            config: updateConfig,
            version: pending,
        });
        await stopServer(server);
        await startActiveVersion();
    }

    return {
        /** The server the launcher last started, which may still be starting or have exited. */
        findServer() {
            return launcherState.server;
        },
        async start() {
            await runExclusively(startActiveVersion);
        },
        async maintain() {
            await runExclusively(maintainServer);
        },
        /** Also deletes the versions nothing runs or falls back to anymore. */
        async installLatestVersion() {
            await removeUnusedVersions({
                config: updateConfig,
            });
            const version = await fetchLatestPublishedVersion({
                config: updateConfig,
            });
            const activeVersions = await readLocalVersionStatus({
                config: updateConfig,
            });
            if (
                activeVersions?.pending !== version &&
                shouldInstallVersion({
                    version,
                    activeVersions,
                })
            ) {
                log.info(`Installing office-vir ${version}.`);
                await installVersion({
                    config: updateConfig,
                    version,
                });
            }
        },
        /** Stops the server, and keeps any restart or swap from starting another. */
        async stop() {
            launcherState.isStopped = true;
            if (launcherState.server) {
                await stopServer(launcherState.server);
            }
        },
    };
}
