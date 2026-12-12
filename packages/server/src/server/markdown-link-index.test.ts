import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {PGlite} from '@electric-sql/pglite';
import {mkdir, mkdtemp, rm, stat, utimes, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createMarkdownLinkIndex} from './markdown-link-index.js';

describe(createMarkdownLinkIndex.name, () => {
    it('reads a document again only once its modified time changes, and forgets deleted ones', async () => {
        const documentsDir = await mkdtemp(join(tmpdir(), 'office-vir-links-'));
        const database = new PGlite();
        try {
            await mkdir(join(documentsDir, 'notes'));
            const documentPath = join(documentsDir, 'notes', 'doc.md');
            await writeFile(documentPath, '![](pics/a.png)');
            await writeFile(join(documentsDir, 'plain.md'), 'no images');
            await writeFile(join(documentsDir, 'other.txt'), '![](notes/pics/a.png)');
            const {mtimeMs} = await stat(documentPath);
            const index = await createMarkdownLinkIndex(database);
            /** A second index on the same database finds the first one's table. */
            const reopened = await createMarkdownLinkIndex(database);
            async function find() {
                await index.refresh(documentsDir);
                return {
                    image: await reopened.findDocumentsAffectedByMove('notes/pics/a.png'),
                    imageFolder: await reopened.findDocumentsAffectedByMove('notes/pics'),
                    documentFolder: await reopened.findDocumentsAffectedByMove('notes'),
                    movedImage: await reopened.findDocumentsAffectedByMove('b.png'),
                    similarName: await reopened.findDocumentsAffectedByMove('notes/pic'),
                };
            }
            const linked = {
                image: [
                    'notes/doc.md',
                ],
                imageFolder: [
                    'notes/doc.md',
                ],
                documentFolder: [
                    'notes/doc.md',
                ],
                movedImage: [],
                similarName: [],
            };

            const first = await find();
            await writeFile(documentPath, '![](../b.png)');
            await utimes(documentPath, mtimeMs / 1000, mtimeMs / 1000);
            const sameTime = await find();
            await utimes(documentPath, mtimeMs / 1000 + 5, mtimeMs / 1000 + 5);
            const laterTime = await find();
            await rm(documentPath);
            const deleted = await find();

            assert.deepEquals(
                {
                    first,
                    sameTime,
                    laterTime,
                    deleted,
                },
                {
                    first: linked,
                    sameTime: linked,
                    laterTime: {
                        image: [],
                        imageFolder: [],
                        documentFolder: [
                            'notes/doc.md',
                        ],
                        movedImage: [
                            'notes/doc.md',
                        ],
                        similarName: [],
                    },
                    deleted: {
                        image: [],
                        imageFolder: [],
                        documentFolder: [],
                        movedImage: [],
                        similarName: [],
                    },
                },
            );
        } finally {
            await database.close();
            await rm(documentsDir, {
                recursive: true,
                force: true,
            });
        }
    });
});
