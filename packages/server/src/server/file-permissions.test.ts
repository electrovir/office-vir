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
    it('refuses a path the user created that is no longer listed under that name', async () => {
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
                },
                {
                    listed: true,
                    unlisted: false,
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
