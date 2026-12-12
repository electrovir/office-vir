import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {filterExistingFolders} from './existing-folders.js';

async function createScratchDir() {
    return await mkdtemp(join(tmpdir(), 'office-vir-fonts-'));
}

describe(filterExistingFolders.name, () => {
    it('skips folders that do not exist, and files', async () => {
        const scratchDir = await createScratchDir();
        try {
            await mkdir(join(scratchDir, 'present'));
            await writeFile(join(scratchDir, 'file'), '');

            assert.deepEquals(
                await filterExistingFolders([
                    join(scratchDir, 'missing'),
                    join(scratchDir, 'present'),
                    join(scratchDir, 'file'),
                ]),
                [join(scratchDir, 'present')],
            );
        } finally {
            await rm(scratchDir, {
                recursive: true,
                force: true,
            });
        }
    });
});
