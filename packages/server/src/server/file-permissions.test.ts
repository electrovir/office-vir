import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {PGlite} from '@electric-sql/pglite';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {UserRole} from '../user-role.js';
import {canModifyPath} from './file-permissions.js';
import {createFileRecords} from './file-records.js';

describe(canModifyPath.name, () => {
    it('only allows a file the user created under the exact name it is listed as', async () => {
        const documentsDir = await mkdtemp(join(tmpdir(), 'office-vir-permissions-'));
        try {
            const fileRecords = await createFileRecords(new PGlite());
            await writeFile(join(documentsDir, 'Notes.md'), '');
            await fileRecords.record({
                path: 'Notes.md',
                userName: 'bob',
            });
            await fileRecords.record({
                path: 'notes.md',
                userName: 'bob',
            });
            await writeFile(join(documentsDir, 'Report.md'), '');
            await fileRecords.record({
                path: 'Report.md',
                userName: 'alice',
            });
            await fileRecords.record({
                path: 'report.md',
                userName: 'bob',
            });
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
                    listed: await canBobModify('Notes.md'),
                    unlisted: await canBobModify('notes.md'),
                    createdByAlice: await canBobModify('Report.md'),
                },
                {
                    listed: true,
                    unlisted: false,
                    createdByAlice: false,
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
