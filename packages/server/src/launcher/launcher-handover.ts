import {log} from '@augment-vir/common';
import {type ChildProcess} from 'node:child_process';
import {lockDataDir} from '../server/data-dir-lock.js';
import {LauncherHandover, waitForFirstMessage} from './launcher-ipc.js';

/**
 * Resolves with `successor`, a newer version's launcher, once it is ready to take over. Kills it
 * and resolves with `undefined` when it exits or runs out of time first.
 */
export async function waitForSuccessor(successor: Readonly<ChildProcess>) {
    const message = await waitForFirstMessage({
        child: successor,
        timeout: {
            seconds: 30,
        },
    });
    if (message === LauncherHandover.Ready) {
        return successor;
    }
    log.error("The newer version's launcher failed to start. Keeping this one.");
    successor.kill('SIGKILL');
    return undefined;
}

/** Tells `successor` to take over as soon as this process exits. Rejects when it already exited. */
export async function handOver(successor: Readonly<ChildProcess>) {
    await new Promise<void>((resolve, reject) => {
        successor.send(LauncherHandover.TakeOver, (error) => {
            if (error) {
                reject(error);
            } else {
                resolve();
            }
        });
    });
}

/**
 * For a launcher that an older version's launcher started: waits for that one to close their
 * channel, which it does by exiting or by keeping its place. Claims `dataDir` and resolves with
 * `true` only when that one told this one to take over first.
 */
export async function waitToTakeOver(dataDir: string) {
    const isTakingOver = await new Promise<boolean>((resolve) => {
        const messages: unknown[] = [];
        process.on('message', (message) => messages.push(message));
        process.once('disconnect', () => resolve(messages.includes(LauncherHandover.TakeOver)));
        process.send?.(LauncherHandover.Ready);
    });
    if (isTakingOver) {
        /** While the older launcher runs, this claims nothing, since that one is the parent. */
        await lockDataDir(dataDir);
    }
    return isTakingOver;
}
