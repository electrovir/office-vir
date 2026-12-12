import {extractErrorMessage, log, type MaybePromise} from '@augment-vir/common';
import {convertDuration, type AnyDuration} from 'date-vir';
import {watch, type FSWatcher} from 'node:fs';
import {filterExistingFolders} from '../util/existing-folders.js';

/**
 * Calls `onSettled` once changes in any of `folders` (and their subfolders) stop arriving for
 * `settleDuration`. A change that lands while `onSettled` runs triggers one more run after it
 * finishes. A failing `onSettled` is logged and watching goes on. Folders that don't exist are
 * checked for every `existenceCheckInterval`, and one appearing or disappearing counts as a change.
 * Resolves to a function that stops watching.
 */
export async function watchFolders({
    folders,
    settleDuration,
    existenceCheckInterval,
    onSettled,
}: Readonly<{
    folders: ReadonlyArray<string>;
    settleDuration: AnyDuration;
    existenceCheckInterval: AnyDuration;
    onSettled: () => MaybePromise<void>;
}>) {
    const state: {
        timeout: ReturnType<typeof setTimeout> | undefined;
        isRunning: boolean;
        isStopped: boolean;
        isChangedWhileRunning: boolean;
    } = {
        timeout: undefined,
        isRunning: false,
        isStopped: false,
        isChangedWhileRunning: false,
    };

    async function runSettled() {
        state.isRunning = true;
        try {
            /** A deletion can wake fs.watch before the next existence check. */
            await updateWatchers();
            if (!state.isStopped) {
                await onSettled();
            }
        } catch (error) {
            log.error(`Watched folder pass failed: ${extractErrorMessage(error)}`);
        }
        state.isRunning = false;
        if (state.isChangedWhileRunning) {
            state.isChangedWhileRunning = false;
            schedule();
        }
    }

    function schedule() {
        if (state.isStopped) {
            return;
        } else if (state.isRunning) {
            state.isChangedWhileRunning = true;
            return;
        }
        clearTimeout(state.timeout);
        state.timeout = setTimeout(
            runSettled,
            convertDuration(settleDuration, {
                milliseconds: true,
            }).milliseconds,
        );
    }

    const watchers = new Map<string, FSWatcher>();

    /**
     * Watches the folders that appeared and stops watching the ones that disappeared. Returns
     * whether any watcher was added or removed.
     */
    async function updateWatchers() {
        const existingFolders = await filterExistingFolders(folders);
        if (state.isStopped) {
            return false;
        }
        const vanishedFolders = [...watchers.keys()].filter(
            (folder) => !existingFolders.includes(folder),
        );
        const appearedFolders = existingFolders.filter((folder) => !watchers.has(folder));
        vanishedFolders.forEach((folder) => {
            watchers.get(folder)?.close();
            watchers.delete(folder);
        });
        const watchedFolders = appearedFolders.filter((folder) => {
            try {
                watchers.set(
                    folder,
                    watch(
                        folder,
                        {
                            recursive: true,
                        },
                        schedule,
                    ).on('error', (error) => {
                        log.error(`Cannot watch ${folder}: ${extractErrorMessage(error)}`);
                    }),
                );
                return true;
            } catch (error) {
                /** The folder stays unwatched, so the next existence check tries it again. */
                log.error(`Cannot watch ${folder}: ${extractErrorMessage(error)}`);
                return false;
            }
        });
        return vanishedFolders.length + watchedFolders.length > 0;
    }

    await updateWatchers();
    const existenceCheck = setInterval(
        async () => {
            try {
                if (!state.isRunning && (await updateWatchers())) {
                    schedule();
                }
            } catch (error) {
                log.error(`Checking watched folders failed: ${extractErrorMessage(error)}`);
            }
        },
        convertDuration(existenceCheckInterval, {
            milliseconds: true,
        }).milliseconds,
    );

    return () => {
        state.isStopped = true;
        clearInterval(existenceCheck);
        clearTimeout(state.timeout);
        watchers.forEach((watcher) => {
            watcher.close();
        });
    };
}
