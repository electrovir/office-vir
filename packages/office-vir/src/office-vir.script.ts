#!/usr/bin/env node
/**
 * `npx office-vir`: installs the latest release when none is installed, starts it in the
 * background, and opens it in the browser.
 */

import {waitUntil} from '@augment-vir/assert';
import {extractErrorMessage, log} from '@augment-vir/common';
import {OperatingSystem} from '@augment-vir/node';
import {parseArgs} from 'cli-vir';
import {execFile, spawn} from 'node:child_process';
import {mkdir, open} from 'node:fs/promises';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {activateVersion, fetchLatestPublishedVersion, readLocalVersionStatus} from 'update-vir';
import {buildUrl} from 'url-vir';
import {applyConfigFile, configArgDefinitions} from './config-file.js';
import {buildDataDirLockPath, isProcessRunning, readDataDirLockHolder} from './data-dir-lock.js';
import {isServingOfficeVir} from './is-serving.js';
import {
    AppScript,
    readServerOperatingSystem,
    type ServerOperatingSystem,
} from './release-layout.js';
import {
    launcherLogFileName,
    resolveServerArgs,
    serverArgDefinitions,
    serverStartTimeout,
    toServerArgs,
} from './server-args.js';
import {getAppScriptPath, getOfficeVirUpdateConfig} from './update-config.js';

const execFileAsync = promisify(execFile);

const browserOpenCommands: Readonly<Record<ServerOperatingSystem, string>> = {
    [OperatingSystem.Mac]: 'open',
    [OperatingSystem.Linux]: 'xdg-open',
};

/**
 * Waits for office-vir to serve on `port`, or for `hasStopped` to say the process starting it
 * stopped first, since it keeps running while it serves. Resolves whether it serves.
 */
async function waitForStart({
    port,
    timeoutMessage,
    hasStopped,
}: Readonly<{
    port: number;
    timeoutMessage: string;
    hasStopped: () => boolean;
}>) {
    await waitUntil.isTrue(
        async () => hasStopped() || (await isServingOfficeVir(port)),
        {
            interval: {
                seconds: 1,
            },
            timeout: serverStartTimeout,
        },
        timeoutMessage,
    );
    return !hasStopped();
}

function buildStartErrorMessage(logPath: string) {
    return `office-vir didn't start. Its output is in ${logPath}`;
}

/** The pid of the running launcher that holds `dataDir`, if there is one. */
async function findRunningLauncher(dataDir: string) {
    const pid = await readDataDirLockHolder(dataDir);
    return pid != undefined && isProcessRunning(pid) ? pid : undefined;
}

/** Waits for a launcher that this command didn't start to serve on `port`. */
async function waitForOtherLauncher({
    port,
    logPath,
    dataDir,
    launcherPid,
}: Readonly<{
    port: number;
    logPath: string;
    dataDir: string;
    launcherPid: number;
}>) {
    const isStarted = await waitForStart({
        port,
        timeoutMessage: `Another process (${launcherPid}) holds ${buildDataDirLockPath(dataDir)} and isn't serving office-vir on port ${port}. If it isn't office-vir, delete the lock.`,
        hasStopped() {
            return !isProcessRunning(launcherPid);
        },
    });
    if (!isStarted) {
        await waitForOtherLauncher({
            port,
            logPath,
            dataDir,
            /** A launcher also stops when a newer version's launcher takes the lock over from it. */
            launcherPid: await waitUntil.isDefined(
                () => findRunningLauncher(dataDir),
                {
                    interval: {
                        milliseconds: 200,
                    },
                    timeout: {
                        seconds: 5,
                    },
                },
                buildStartErrorMessage(logPath),
            ),
        });
    }
}

async function readOrInstallActiveVersion() {
    const config = getOfficeVirUpdateConfig();
    const activeVersions = await readLocalVersionStatus({
        config,
    });
    if (activeVersions) {
        return activeVersions.active;
    }
    const version = await fetchLatestPublishedVersion({
        config,
    });
    log.info(`Installing office-vir ${version}...`);
    await activateVersion({
        config,
        version,
    });
    return version;
}

try {
    const options = resolveServerArgs(
        await applyConfigFile(
            parseArgs(
                process.argv,
                {
                    ...serverArgDefinitions,
                    ...configArgDefinitions,
                },
                {
                    binName: 'office-vir',
                    packageJsonPath: undefined,
                    importMeta: import.meta,
                },
            ),
        ),
    );
    const origin = buildUrl(options.httpsCertPath ? 'https://localhost' : 'http://localhost', {
        port: options.port,
    }).origin;

    const logPath = join(options.dataDir, launcherLogFileName);
    const launcherPid = await findRunningLauncher(options.dataDir);

    if (await isServingOfficeVir(options.port)) {
        log.info(`office-vir is already running at ${origin}`);
    } else if (launcherPid) {
        /** Starting another would only fail on the lock. */
        log.info('office-vir is already starting...');
        await waitForOtherLauncher({
            port: options.port,
            logPath,
            dataDir: options.dataDir,
            launcherPid,
        });
    } else {
        const version = await readOrInstallActiveVersion();
        await mkdir(options.dataDir, {
            recursive: true,
            mode: 0o700,
        });
        /** Appends, so a launch that loses the lock keeps the winning launch's output. */
        const logFile = await open(logPath, 'a', 0o600);
        try {
            const launcher = spawn(
                process.execPath,
                [
                    getAppScriptPath({
                        version,
                        script: AppScript.Launcher,
                    }),
                    ...toServerArgs(options),
                ],
                {
                    detached: true,
                    stdio: [
                        'ignore',
                        logFile.fd,
                        logFile.fd,
                    ],
                },
            );
            launcher.unref();
            log.info(`Starting office-vir ${version}...`);
            const isStarted = await waitForStart({
                port: options.port,
                timeoutMessage: buildStartErrorMessage(logPath),
                hasStopped() {
                    return launcher.exitCode != undefined || launcher.signalCode != undefined;
                },
            });
            if (!isStarted) {
                /**
                 * When another `npx office-vir` started its launcher in the same moment, this one's
                 * launcher exits after losing the lock to it.
                 */
                const winnerPid = await findRunningLauncher(options.dataDir);
                if (winnerPid == undefined) {
                    throw new Error(buildStartErrorMessage(logPath));
                }
                log.info('office-vir is already running.');
                await waitForOtherLauncher({
                    port: options.port,
                    logPath,
                    dataDir: options.dataDir,
                    launcherPid: winnerPid,
                });
            }
        } finally {
            await logFile.close();
        }
    }

    try {
        await execFileAsync(browserOpenCommands[readServerOperatingSystem()], [
            origin,
        ]);
    } catch (error) {
        log.warning(`Open ${origin} in your browser: ${extractErrorMessage(error)}`);
    }
    log.success(
        `office-vir is at ${origin}. Add users with \`npx --package=office-vir office-vir-add-user --name <name>\`.`,
    );
    process.exit(0);
} catch (error) {
    log.error(error);
    process.exit(1);
}
