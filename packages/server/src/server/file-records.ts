// cspell:word recordset timestamptz
import {assertWrap} from '@augment-vir/assert';
import type {PGlite} from '@electric-sql/pglite';
import {type PathKey, toPathKey} from '../util/path-key.js';
import {createDatabaseQuery} from './database-query.js';

const fileColumns = 'path, id, user_name, created_at';

/** What {@link fileColumns} selects. */
type FileRow = {
    path: PathKey;
    id: string;
    user_name: string;
    created_at: Date;
};

/**
 * Remembers, in `database`, the id of each document, image, and folder, when it was created, and
 * which user owns it: whoever created it, until it is given to someone else. The id stays with a
 * file when it moves, and a file that later takes its name gets another one, so an editor that
 * opened the old file can't save over the new one.
 *
 * A document or image that was put in the documents folder some other way has no record until the
 * library lists it, and a folder that was put there that way never gets one.
 *
 * Every letter case of a path has the one record, so paths are stored as {@link toPathKey} gives
 * them.
 *
 * Its table is in its own schema, away from the tables DocService keeps in the same database.
 */
export async function createFileRecords(database: PGlite) {
    const query = createDatabaseQuery(database);

    await database.exec(
        [
            'CREATE SCHEMA IF NOT EXISTS office_vir',
            'CREATE TABLE IF NOT EXISTS office_vir.files (path text PRIMARY KEY, id uuid NOT NULL DEFAULT gen_random_uuid(), user_name text)',
            'ALTER TABLE office_vir.files ADD COLUMN IF NOT EXISTS created_at timestamptz',
        ].join(';'),
    );

    /** Forgets `path` and, when it is a folder, everything inside it. */
    async function forget(path: string) {
        await query('DELETE FROM office_vir.files WHERE path = $1 OR starts_with(path, $2)', [
            toPathKey(path),
            `${toPathKey(path)}/`,
        ]);
    }

    return {
        forget,
        /**
         * Records that `userName` just created `path`, as a new file even if the name was in use,
         * and gives its id.
         */
        async record({path, userName}: Readonly<{path: string; userName: string}>) {
            const [row] = await query<{id: string}>(
                'INSERT INTO office_vir.files (path, user_name, created_at) VALUES ($1, $2, now()) ON CONFLICT (path) DO UPDATE SET id = EXCLUDED.id, user_name = EXCLUDED.user_name, created_at = EXCLUDED.created_at RETURNING id',
                [
                    toPathKey(path),
                    userName,
                ],
            );
            return assertWrap.isDefined(row).id;
        },
        /** Carries the records of `from`, and of everything inside it, over to its new path. */
        async move({from, to}: Readonly<{from: string; to: string}>) {
            const fromKey = toPathKey(from);
            const toKey = toPathKey(to);
            if (fromKey === toKey) {
                return;
            }
            /** Left behind by an entry that was deleted outside of office-vir. */
            await forget(to);
            await query(
                'UPDATE office_vir.files SET path = $2 || substr(path, length($1) + 1) WHERE path = $1 OR starts_with(path, $3)',
                [
                    fromKey,
                    toKey,
                    `${fromKey}/`,
                ],
            );
        },
        /** Makes `to` the owner of everything that `from` owns. */
        async changeOwner({from, to}: Readonly<{from: string; to: string}>) {
            await query('UPDATE office_vir.files SET user_name = $2 WHERE user_name = $1', [
                from,
                to,
            ]);
        },
        /** The {@link toPathKey key} of each path that `userName` owns. */
        async listPathKeysOwnedBy(userName: string) {
            return (
                await query<{path: PathKey}>(
                    'SELECT path FROM office_vir.files WHERE user_name = $1 ORDER BY path',
                    [
                        userName,
                    ],
                )
            ).map((row) => row.path);
        },
        /**
         * The record of each of `files`, in the same order. A file with no record yet gets one,
         * with its `createdAt` and with `defaultOwnerName` as its owner. That date has to be kept
         * here, because every save replaces the file on disk with a new one.
         */
        async ensureRecords({
            files,
            defaultOwnerName,
        }: Readonly<{
            files: ReadonlyArray<Readonly<{path: string; createdAt: Date}>>;
            defaultOwnerName: string;
        }>) {
            const existing = await query<FileRow>(
                `SELECT ${fileColumns} FROM office_vir.files WHERE created_at IS NOT NULL AND user_name IS NOT NULL`,
            );
            const existingKeys = new Set(existing.map(({path}) => path));
            const unrecorded = files
                .map(({path, createdAt}) => {
                    return {
                        path: toPathKey(path),
                        created_at: createdAt,
                    };
                })
                .filter(({path}) => !existingKeys.has(path));
            const added = unrecorded.length
                ? await query<FileRow>(
                      `INSERT INTO office_vir.files AS files (path, created_at, user_name) SELECT path, created_at, $2 FROM json_to_recordset($1::json) AS unrecorded (path text, created_at timestamptz) ON CONFLICT (path) DO UPDATE SET created_at = COALESCE(files.created_at, EXCLUDED.created_at), user_name = COALESCE(files.user_name, EXCLUDED.user_name) RETURNING ${fileColumns}`,
                      [
                          JSON.stringify(unrecorded),
                          defaultOwnerName,
                      ],
                  )
                : [];
            const rowsByPath = new Map(
                [
                    ...existing,
                    ...added,
                ].map((row) => {
                    return [
                        row.path,
                        row,
                    ];
                }),
            );
            return files.map(({path}) => {
                const row = assertWrap.isDefined(rowsByPath.get(toPathKey(path)));
                return {
                    id: row.id,
                    ownerName: row.user_name,
                    createdAt: row.created_at,
                };
            });
        },
        /** The {@link toPathKey key} of the path that the file with this id is at. */
        async findPathKey(id: string) {
            const [row] = await query<{path: PathKey}>(
                'SELECT path FROM office_vir.files WHERE id = $1',
                [
                    id,
                ],
            );
            return row?.path;
        },
        async findId(path: string) {
            const [row] = await query<{id: string}>(
                'SELECT id FROM office_vir.files WHERE path = $1',
                [
                    toPathKey(path),
                ],
            );
            return row?.id;
        },
    };
}

export type FileRecords = Awaited<ReturnType<typeof createFileRecords>>;
