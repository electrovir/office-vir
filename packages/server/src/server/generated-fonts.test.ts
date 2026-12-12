import {assert} from '@augment-vir/assert';
import {createUuidV4} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {mkdir, mkdtemp, readdir, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildFontSetPaths, removeFontSets} from './generated-fonts.js';

describe(removeFontSets.name, () => {
    it('removes only obsolete generated sets and leaves unrelated entries alone', async () => {
        const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-font-cleanup-'));
        try {
            const live = `fonts-${createUuidV4()}`;
            const previous = `fonts-${createUuidV4()}`;
            const stale = `fonts-${createUuidV4()}`;
            const unrelated = `fonts-${createUuidV4()}`;
            const file = `fonts-${createUuidV4()}`;
            const link = `fonts-${createUuidV4()}`;
            await Promise.all(
                [
                    live,
                    previous,
                    stale,
                    'fonts-backup',
                ].map(async (name) => {
                    await mkdir(buildFontSetPaths(join(dataDir, name)).thumbnailsDir, {
                        recursive: true,
                    });
                }),
            );
            await mkdir(join(dataDir, unrelated));
            await writeFile(join(dataDir, file), 'keep');
            await symlink(join(dataDir, live), join(dataDir, link));
            await removeFontSets({
                dataDir,
                keptSetNames: [
                    live,
                    previous,
                ],
            });
            assert.deepEquals(
                (await readdir(dataDir)).toSorted(),
                [
                    live,
                    previous,
                    'fonts-backup',
                    unrelated,
                    file,
                    link,
                ].toSorted(),
            );
        } finally {
            await rm(dataDir, {
                recursive: true,
                force: true,
            });
        }
    });
});
