import {assert} from '@augment-vir/assert';
import {awaitedBlockingMap, wrapPromiseInTimeout} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readDocument, readRequestedPath} from './requested-paths.js';

async function withDocumentsDir(test: (documentsDir: string) => Promise<void>) {
    const documentsDir = await mkdtemp(join(tmpdir(), 'office-vir-requested-'));
    try {
        await mkdir(join(documentsDir, 'Taxes', 'Old'), {
            recursive: true,
        });
        await writeFile(join(documentsDir, 'Taxes', 'Old', 'Notes.md'), '');
        await test(documentsDir);
    } finally {
        await rm(documentsDir, {
            recursive: true,
            force: true,
        });
    }
}

describe(readRequestedPath.name, () => {
    it('spells what is on disk the way the disk does, and leaves the rest as requested', async () => {
        await withDocumentsDir(async (documentsDir) => {
            assert.deepEquals(
                await awaitedBlockingMap(
                    [
                        'Taxes/Old/Notes.md',
                        'taxes/old/notes.md',
                        'TAXES/OLD/NOTES.MD',
                        'taxes/New.md',
                        'Other/New.md',
                    ],
                    async (rawPath) => {
                        return await readRequestedPath({
                            documentsDir,
                            rawPath,
                        });
                    },
                ),
                [
                    'Taxes/Old/Notes.md',
                    'Taxes/Old/Notes.md',
                    'Taxes/Old/Notes.md',
                    'Taxes/New.md',
                    'Other/New.md',
                ],
            );
        });
    });
    it('reads no more folders than there are, however long the path is', async () => {
        await withDocumentsDir(async (documentsDir) => {
            const missing = 'a/'.repeat(30_000);

            assert.strictEquals(
                await wrapPromiseInTimeout(
                    {
                        seconds: 5,
                    },
                    readRequestedPath({
                        documentsDir,
                        rawPath: `taxes/${missing}b.md`,
                    }),
                ),
                `Taxes/${missing}b.md`,
            );
        });
    });
    it('refuses a path that leaves the documents folder', async () => {
        await withDocumentsDir(async (documentsDir) => {
            await assert.throws(
                readRequestedPath({
                    documentsDir,
                    rawPath: 'taxes/../../secret.docx',
                }),
                {
                    matchMessage: 'is not a valid name.',
                },
            );
        });
    });
});

describe(readDocument.name, () => {
    it('refuses a file that is not a supported document', async () => {
        await withDocumentsDir(async (documentsDir) => {
            await assert.throws(
                readDocument({
                    documentsDir,
                    rawPath: 'taxes/2026.txt',
                }),
                {
                    matchMessage: 'is not a supported document.',
                },
            );
        });
    });
});
