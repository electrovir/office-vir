import {readFileIfExists} from '@augment-vir/node';
import {join} from 'node:path';

/**
 * Whether `error` is a Node system error with errno `code`, such as `EEXIST`.
 *
 * @category Internal
 */
export function hasErrorCode(error: unknown, code: string) {
    return error instanceof Error && 'code' in error && error.code === code;
}

/**
 * Whether a process with `pid` is running, including one that belongs to another user.
 *
 * @category Internal
 */
export function isProcessRunning(pid: number) {
    /** `process.kill` takes 0 and negative process ids as process groups, which always exist. */
    if (!Number.isInteger(pid) || pid <= 0) {
        return false;
    }
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return hasErrorCode(error, 'EPERM');
    }
}

/**
 * The file a server writes its pid into while it uses `dataDir`.
 *
 * @category Internal
 */
export function buildDataDirLockPath(dataDir: string) {
    return join(dataDir, 'server.lock');
}

/**
 * The pid written in `dataDir`'s lock, whether or not that process still runs. `undefined` when
 * nothing holds the lock or it doesn't hold a pid.
 *
 * @category Internal
 */
export async function readDataDirLockHolder(dataDir: string) {
    const pid = Number(await readFileIfExists(buildDataDirLockPath(dataDir)));
    return Number.isInteger(pid) && pid > 0 ? pid : undefined;
}
