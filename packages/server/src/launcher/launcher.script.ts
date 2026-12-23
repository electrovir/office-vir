/**
 * Runs the active installed version's server on the public port, and keeps the installed versions
 * current: it installs each newer release in the background, then swaps it in once no document is
 * open. A version that fails to start is rejected and the version before it runs instead. Started
 * by `npx office-vir`, and runs until stopped or until it hands over to a newer version's
 * launcher.
 */

import {extractErrorMessage, log} from '@augment-vir/common';
import {parseArgs} from 'cli-vir';
import {type AnyDuration, convertDuration} from 'date-vir';
import {fork} from 'node:child_process';
import {
    AppScript,
    getAppScriptPath,
    getOfficeVirUpdateConfig,
    resolveServerArgs,
    serverArgDefinitions,
    toServerArgs,
} from 'office-vir';
import {getVersionDir} from 'update-vir';
import {vendorDirEnvVar} from '../file-paths.js';
import {lockDataDir} from '../server/data-dir-lock.js';
import {waitToTakeOver} from './launcher-handover.js';
import {rotateLauncherLog} from './launcher-log.js';
import {createLauncher} from './launcher.js';

/** Logs a failed background check instead of stopping the launcher, since the next one may pass. */
function repeat({
    callback,
    interval,
}: Readonly<{callback: () => Promise<void>; interval: Readonly<AnyDuration>}>) {
    async function run() {
        try {
            await callback();
        } catch (error) {
            log.warning(extractErrorMessage(error));
        }
    }
    void run();
    setInterval(
        run,
        convertDuration(interval, {
            milliseconds: true,
        }).milliseconds,
    );
}

try {
    const options = resolveServerArgs(
        parseArgs(process.argv, serverArgDefinitions, {
            binName: undefined,
            packageJsonPath: undefined,
            importMeta: import.meta,
        }),
    );
    const updateConfig = getOfficeVirUpdateConfig();
    const launcher = createLauncher({
        options,
        updateConfig,
        forkVersion(version) {
            return fork(
                getAppScriptPath({
                    version,
                    script: AppScript.Server,
                }),
                toServerArgs(options),
                {
                    env: {
                        ...process.env,
                        [vendorDirEnvVar]: getVersionDir({
                            config: updateConfig,
                            version,
                        }),
                    },
                },
            );
        },
        forkLauncher(version) {
            return fork(
                getAppScriptPath({
                    version,
                    script: AppScript.Launcher,
                }),
                toServerArgs(options),
            );
        },
        exit() {
            process.exit(0);
        },
    });
    async function stopLauncher() {
        await launcher.stop();
        process.exit(0);
    }
    process.once('SIGINT', stopLauncher);
    process.once('SIGTERM', stopLauncher);
    /** Only an older version's launcher starts this one with an IPC channel. */
    const isSuccessor = !!process.send;
    if (!isSuccessor) {
        await lockDataDir(options.dataDir);
    } else if (!(await waitToTakeOver(options.dataDir))) {
        process.exit(0);
    }
    repeat({
        callback() {
            return rotateLauncherLog(options.dataDir);
        },
        interval: {
            minutes: 1,
        },
    });
    /**
     * A failed start ends a launcher that a user just ran. Nobody would notice a successor ending,
     * so it leaves the start to the maintenance passes, which retry.
     */
    if (!isSuccessor) {
        await launcher.start();
    }
    repeat({
        callback() {
            return launcher.installLatestVersion();
        },
        interval: {
            minutes: 60,
        },
    });
    repeat({
        callback() {
            return launcher.maintain();
        },
        interval: {
            minutes: 1,
        },
    });
} catch (error) {
    log.error(error);
    process.exit(1);
}
