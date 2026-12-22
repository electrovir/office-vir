import {assertWrap} from '@augment-vir/assert';
import type {PGlite} from '@electric-sql/pglite';
import {createDatabaseQuery} from './database-query.js';

/**
 * Remembers, in `database`, the id of each document, image, and folder, and which user created it.
 * The id stays with a file when it moves, and a file that later takes its name gets another one, so
 * an editor that opened the old file can't save over the new one.
 *
 * An entry that was put in the documents folder some other way has no known creator, and no record
 * until an editor opens it.
 *
 * Its table is in its own schema, away from the tables DocService keeps in the same database.
 */
export async function createFileRecords(database: PGlite) {
    const query = createDatabaseQuery(database);

    await database.exec(
        [
            'CREATE SCHEMA IF NOT EXISTS office_vir',
            'CREATE TABLE IF NOT EXISTS office_vir.files (path text PRIMARY KEY, id uuid NOT NULL DEFAULT gen_random_uuid(), user_name text)',
        ].join(';'),
    );

    /** Forgets `path` and, when it is a folder, everything inside it. */
    async function forget(path: string) {
        await query('DELETE FROM office_vir.files WHERE path = $1 OR starts_with(path, $2)', [
            path,
            `${path}/`,
        ]);
    }

    return {
        forget,
        /** Records that `userName` just created `path`, as a new file even if the name was in use. */
        async record({path, userName}: Readonly<{path: string; userName: string}>) {
            await query(
                'INSERT INTO office_vir.files (path, user_name) VALUES ($1, $2) ON CONFLICT (path) DO UPDATE SET id = EXCLUDED.id, user_name = EXCLUDED.user_name',
                [
                    path,
                    userName,
                ],
            );
        },
        /** Carries the records of `from`, and of everything inside it, over to its new path. */
        async move({from, to}: Readonly<{from: string; to: string}>) {
            /** Left behind by an entry that was deleted outside of office-vir. */
            await forget(to);
            await query(
                'UPDATE office_vir.files SET path = $2 || substr(path, length($1) + 1) WHERE path = $1 OR starts_with(path, $3)',
                [
                    from,
                    to,
                    `${from}/`,
                ],
            );
        },
        /** Leaves everything `userName` created with no known creator. */
        async forgetUser(userName: string) {
            await query('UPDATE office_vir.files SET user_name = NULL WHERE user_name = $1', [
                userName,
            ]);
        },
        async listPathsCreatedBy(userName: string) {
            return (
                await query<{path: string}>(
                    'SELECT path FROM office_vir.files WHERE user_name = $1 ORDER BY path',
                    [
                        userName,
                    ],
                )
            ).map((row) => row.path);
        },
        /** The id of the file at `path`, which gets one if it has none yet. */
        async ensureId(path: string) {
            const [row] = await query<{id: string}>(
                /** `DO NOTHING` would return no row for a file that already has an id. */
                'INSERT INTO office_vir.files (path) VALUES ($1) ON CONFLICT (path) DO UPDATE SET path = EXCLUDED.path RETURNING id',
                [
                    path,
                ],
            );
            return assertWrap.isDefined(row).id;
        },
        async findId(path: string) {
            const [row] = await query<{id: string}>(
                'SELECT id FROM office_vir.files WHERE path = $1',
                [
                    path,
                ],
            );
            return row?.id;
        },
    };
}

export type FileRecords = Awaited<ReturnType<typeof createFileRecords>>;
