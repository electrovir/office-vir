import {assert} from '@augment-vir/assert';
import {selectFrom} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {PGlite} from '@electric-sql/pglite';
import {createUtcFullDate, toJsDate} from 'date-vir';
import {createFileRecords} from './file-records.js';

describe(createFileRecords.name, () => {
    it('gives a file that has no owner the default one for good', async () => {
        const database = new PGlite();
        const fileRecords = await createFileRecords(database);
        const createdAt = toJsDate(createUtcFullDate('2026-01-02T03:04:05.000Z'));
        async function ensureOwnerNames(defaultOwnerName: string) {
            return (
                await fileRecords.ensureRecords({
                    files: [
                        'new.md',
                        'ownerless.md',
                        'bob.md',
                    ].map((path) => {
                        return {
                            path,
                            createdAt,
                        };
                    }),
                    defaultOwnerName,
                })
            ).map((record) => {
                return selectFrom(record, {
                    id: true,
                    ownerName: true,
                });
            });
        }
        await fileRecords.record({
            path: 'bob.md',
            userName: 'bob',
        });
        const ownerlessId = await fileRecords.record({
            path: 'ownerless.md',
            userName: 'carol',
        });
        /** Records saved before every file had an owner look like this. */
        await database.query('UPDATE office_vir.files SET user_name = NULL WHERE id = $1', [
            ownerlessId,
        ]);

        const first = await ensureOwnerNames('alice');
        const second = await ensureOwnerNames('dave');

        assert.deepEquals(
            {
                ownerNames: first.map(({ownerName}) => ownerName),
                ownerlessId: first[1]?.id,
                second,
            },
            {
                ownerNames: [
                    'alice',
                    'alice',
                    'bob',
                ],
                ownerlessId,
                second: first,
            },
        );
    });
});
