import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {PGlite} from '@electric-sql/pglite';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {UserRole} from '../user-role.js';
import {canModifyPath} from './file-permissions.js';
import {createFileRecords} from './file-records.js';

describe(canModifyPath.name, () => {
    it('allows a file its creator made in any letter case, and refuses everyone else', async () => {
        const documentsDir = await mkdtemp(join(tmpdir(), 'office-vir-permissions-'));
        try {
            const fileRecords = await createFileRecords(new PGlite());
            await writeFile(join(documentsDir, 'Notes.md'), '');
            await fileRecords.record({
                path: 'Notes.md',
                userName: 'bob',
            });
            await writeFile(join(documentsDir, 'Report.md'), '');
            await fileRecords.record({
                path: 'Report.md',
                userName: 'alice',
            });
            /** On a disk that ignores letter case, both spellings of `Sub` are the one folder. */
            await Promise.all(
                [
                    'mine/Sub',
                    'mine/sub',
                ].map(async (path) => {
                    await mkdir(join(documentsDir, path), {
                        recursive: true,
                    });
                }),
            );
            await writeFile(join(documentsDir, 'mine/sub/theirs.md'), '');
            await Promise.all(
                [
                    'mine',
                    'mine/Sub',
                ].map(async (path) => {
                    await fileRecords.record({
                        path,
                        userName: 'bob',
                    });
                }),
            );
            async function canBobModify(path: string) {
                return await canModifyPath({
                    path,
                    documentsDir,
                    userName: 'bob',
                    userRole: UserRole.Restricted,
                    fileRecords,
                });
            }

            assert.deepEquals(
                {
                    created: await canBobModify('Notes.md'),
                    createdOtherCase: await canBobModify('NOTES.md'),
                    createdByAlice: await canBobModify('Report.md'),
                    createdByAliceOtherCase: await canBobModify('report.md'),
                    holdsShadowedFileOfOthers: await canBobModify('mine'),
                },
                {
                    created: true,
                    createdOtherCase: true,
                    createdByAlice: false,
                    createdByAliceOtherCase: false,
                    holdsShadowedFileOfOthers: false,
                },
            );
        } finally {
            await rm(documentsDir, {
                recursive: true,
                force: true,
            });
        }
    });
});
