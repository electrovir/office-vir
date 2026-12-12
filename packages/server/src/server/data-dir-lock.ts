import {rmSync} from 'node:fs';
import {chmod, link, mkdir, rm, writeFile} from 'node:fs/promises';
import {
    buildDataDirLockPath,
    hasErrorCode,
    isProcessRunning,
    readDataDirLockHolder,
} from 'office-vir';

/**
 * Claims `dir` for this process until it exits, or does nothing when this process already holds it.
 * Throws when another running process holds it, unless that process is this one's parent: the
 * launcher holds the claim for the servers it starts. A claim left by a process that stopped
 * running is taken over.
 */
export async function lockDir(dir: string) {
    const lockPath = buildDataDirLockPath(dir);
    const pendingPath = `${lockPath}.${process.pid}`;
    await writeFile(pendingPath, `${process.pid}`);
    try {
        /**
         * `link` makes the claim appear with its pid already in it. A claim created with `wx` is
         * empty until its pid is written, and another process that reads it then takes it as
         * stale.
         */
        await link(pendingPath, lockPath);
    } catch (error) {
        if (!hasErrorCode(error, 'EEXIST')) {
            throw error;
        }
        const holderPid = await readDataDirLockHolder(dir);
        if (holderPid === process.ppid || holderPid === process.pid) {
            return;
        } else if (holderPid != undefined && isProcessRunning(holderPid)) {
            throw new Error(
                `Another office-vir (process ${holderPid}) is using ${dir}. If it isn't running, delete ${lockPath}.`,
                {
                    cause: error,
                },
            );
        }
        /**
         * Removing the stale claim must not race another process that read the same stale pid and
         * already replaced the claim with its own, so only one process at a time checks and removes
         * it.
         */
        const takeoverPath = `${lockPath}.takeover`;
        try {
            await writeFile(takeoverPath, `${process.pid}`, {
                flag: 'wx',
            });
        } catch (takeoverError) {
            throw new Error(
                `Another office-vir is starting with ${dir}. If none is, delete ${takeoverPath}.`,
                {
                    cause: takeoverError,
                },
            );
        }
        try {
            if ((await readDataDirLockHolder(dir)) === holderPid) {
                await rm(lockPath, {
                    force: true,
                });
            }
        } finally {
            await rm(takeoverPath, {
                force: true,
            });
        }
        await lockDir(dir);
        return;
    } finally {
        await rm(pendingPath, {
            force: true,
        });
    }
    /** Exit handlers run synchronously. */
    process.once('exit', () => {
        rmSync(lockPath, {
            force: true,
        });
    });
}

/** Claims `dataDir` with {@link lockDir}, so two servers never share its database and documents. */
export async function lockDataDir(dataDir: string) {
    await mkdir(dataDir, {
        recursive: true,
    });
    /** It holds the secrets, the users, and every document. `mkdir`'s mode skips one that exists. */
    await chmod(dataDir, 0o700);
    await lockDir(dataDir);
}
