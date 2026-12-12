import {assert, waitUntil} from '@augment-vir/assert';
import {wait} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {watchFolders} from './font-watcher.js';

async function waitForRunCount(runCount: Readonly<{value: number}>, expected: number) {
    await waitUntil.isTrue(
        () => runCount.value >= expected,
        {
            interval: {
                milliseconds: 25,
            },
            timeout: {
                seconds: 5,
            },
        },
        `Run ${expected} never happened.`,
    );
}

describe(watchFolders.name, () => {
    it('runs once after a burst of changes in a subfolder settles', async () => {
        const scratchDir = await mkdtemp(join(tmpdir(), 'office-vir-watch-'));
        const runCount = {
            value: 0,
        };
        const stopWatching = await watchFolders({
            folders: [scratchDir],
            settleDuration: {
                milliseconds: 200,
            },
            existenceCheckInterval: {
                minutes: 1,
            },
            onSettled() {
                runCount.value++;
            },
        });
        try {
            await mkdir(join(scratchDir, 'sub'));
            await writeFile(join(scratchDir, 'sub', 'a.ttf'), 'a');
            await writeFile(join(scratchDir, 'sub', 'b.ttf'), 'b');
            await wait({
                milliseconds: 700,
            });

            assert.strictEquals(runCount.value, 1);
        } finally {
            stopWatching();
            await rm(scratchDir, {
                recursive: true,
                force: true,
            });
        }
    });

    it('runs again after a change during regeneration without overlapping runs', async () => {
        const scratchDir = await mkdtemp(join(tmpdir(), 'office-vir-watch-'));
        const events: string[] = [];
        const stopWatching = await watchFolders({
            folders: [scratchDir],
            settleDuration: {
                milliseconds: 75,
            },
            existenceCheckInterval: {
                milliseconds: 100,
            },
            async onSettled() {
                events.push('start');
                if (events.length === 1) {
                    await writeFile(join(scratchDir, 'more.ttf'), 'more');
                    await wait({
                        milliseconds: 400,
                    });
                }
                events.push('finish');
            },
        });
        try {
            await writeFile(join(scratchDir, 'first.ttf'), 'first');
            await waitUntil.isTrue(
                () => events.length >= 4,
                {
                    interval: {
                        milliseconds: 50,
                    },
                    timeout: {
                        seconds: 5,
                    },
                },
                'The change during regeneration did not trigger another run.',
            );
            assert.deepEquals(events, [
                'start',
                'finish',
                'start',
                'finish',
            ]);
        } finally {
            stopWatching();
            await rm(scratchDir, {
                recursive: true,
                force: true,
            });
        }
    });

    it('keeps watching after a failed run', async () => {
        const scratchDir = await mkdtemp(join(tmpdir(), 'office-vir-watch-'));
        const runCount = {
            value: 0,
        };
        const stopWatching = await watchFolders({
            folders: [scratchDir],
            settleDuration: {
                milliseconds: 100,
            },
            existenceCheckInterval: {
                minutes: 1,
            },
            onSettled() {
                runCount.value++;
                throw new Error('failed on purpose');
            },
        });
        try {
            await writeFile(join(scratchDir, 'a.ttf'), 'a');
            await waitForRunCount(runCount, 1);
            await writeFile(join(scratchDir, 'b.ttf'), 'b');
            await waitForRunCount(runCount, 2);

            assert.strictEquals(runCount.value, 2);
        } finally {
            stopWatching();
            await rm(scratchDir, {
                recursive: true,
                force: true,
            });
        }
    });

    it('watches a folder created after it started', async () => {
        const scratchDir = await mkdtemp(join(tmpdir(), 'office-vir-watch-'));
        const laterDir = join(scratchDir, 'later');
        const runCount = {
            value: 0,
        };
        const stopWatching = await watchFolders({
            folders: [laterDir],
            settleDuration: {
                milliseconds: 100,
            },
            existenceCheckInterval: {
                milliseconds: 100,
            },
            onSettled() {
                runCount.value++;
            },
        });
        try {
            await mkdir(laterDir);
            await waitForRunCount(runCount, 1);
            const runCountAfterCreating = runCount.value;
            await writeFile(join(laterDir, 'a.ttf'), 'a');
            await waitForRunCount(runCount, 2);

            assert.deepEquals(
                {
                    runCountAfterCreating,
                    runCountAfterAdding: runCount.value,
                },
                {
                    runCountAfterCreating: 1,
                    runCountAfterAdding: 2,
                },
            );
        } finally {
            stopWatching();
            await rm(scratchDir, {
                recursive: true,
                force: true,
            });
        }
    });

    it('counts a watched folder disappearing as a change, and watches it again once it is back', async () => {
        const scratchDir = await mkdtemp(join(tmpdir(), 'office-vir-watch-'));
        const watchedDir = join(scratchDir, 'watched');
        await mkdir(watchedDir);
        const runCount = {
            value: 0,
        };
        const stopWatching = await watchFolders({
            folders: [watchedDir],
            settleDuration: {
                milliseconds: 75,
            },
            existenceCheckInterval: {
                milliseconds: 400,
            },
            onSettled() {
                runCount.value++;
            },
        });
        try {
            await writeFile(join(watchedDir, 'old.ttf'), 'old');
            await rm(watchedDir, {
                recursive: true,
            });
            await waitForRunCount(runCount, 1);
            const runCountAfterRemoving = runCount.value;
            await mkdir(watchedDir);
            await waitForRunCount(runCount, 2);
            const runCountAfterRecreating = runCount.value;
            await writeFile(join(watchedDir, 'a.ttf'), 'a');
            await waitForRunCount(runCount, 3);

            assert.deepEquals(
                {
                    runCountAfterRemoving,
                    runCountAfterRecreating,
                    runCountAfterAdding: runCount.value,
                },
                {
                    runCountAfterRemoving: 1,
                    runCountAfterRecreating: 2,
                    runCountAfterAdding: 3,
                },
            );
        } finally {
            stopWatching();
            await rm(scratchDir, {
                recursive: true,
                force: true,
            });
        }
    });
});
