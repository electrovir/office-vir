import {check} from '@augment-vir/assert';
import {log} from '@augment-vir/common';
import type {PGlite} from '@electric-sql/pglite';
import {readFile, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {
    applyTextEdits,
    findLinkedPaths,
    findMovedLinkEdits,
    findMovedPath,
} from '../markdown-links.js';
import {isPathWithin} from '../util/path-key.js';
import {replaceFile} from '../util/replace-file.js';
import {createDatabaseQuery} from './database-query.js';
import {Editor, findDocumentFormat} from './document-formats.js';
import type {MarkdownSessions} from './markdown-sessions.js';
import {listSafeEntries} from './safe-entries.js';

/**
 * Remembers, in `database`, which files each markdown document links to or shows as an image, so
 * that a move finds the documents whose links it breaks without reading every document. It is only
 * a cache of the documents folder: `refresh` rebuilds whatever is missing or out of date.
 *
 * Its table is in its own schema, away from the tables DocService keeps in the same database.
 */
export async function createMarkdownLinkIndex(database: PGlite) {
    const query = createDatabaseQuery(database);

    await database.exec(
        [
            'CREATE SCHEMA IF NOT EXISTS office_vir',
            'CREATE TABLE IF NOT EXISTS office_vir.markdown_links (path text PRIMARY KEY, modified_at double precision NOT NULL, linked_paths text[] NOT NULL)',
        ].join(';'),
    );

    return {
        /**
         * Brings the index up to date with `documentsDir`. Only a document whose modified time
         * differs from the one it was last read at is read again.
         */
        async refresh(documentsDir: string) {
            const indexed = new Map(
                (
                    await query<{path: string; modified_at: number}>(
                        'SELECT path, modified_at FROM office_vir.markdown_links',
                    )
                ).map((row) => {
                    return [
                        row.path,
                        row.modified_at,
                    ];
                }),
            );
            const stored = (
                await Promise.all(
                    (await listSafeEntries(documentsDir))
                        .filter(({entry, path, isShadowed}) => {
                            return (
                                !isShadowed &&
                                entry.isFile() &&
                                findDocumentFormat(path)?.editor === Editor.Markdown
                            );
                        })
                        .map(async ({path}) => {
                            /** A document deleted since it was listed is left out. */
                            const stats = await stat(join(documentsDir, path)).catch(
                                () => undefined,
                            );
                            return (
                                stats && {
                                    path,
                                    modifiedAt: stats.mtimeMs,
                                }
                            );
                        }),
                )
            ).filter(check.isTruthy);
            const removed = [...indexed.keys()].filter((path) => {
                return !stored.some((document) => document.path === path);
            });
            if (removed.length) {
                await query('DELETE FROM office_vir.markdown_links WHERE path = ANY($1)', [
                    removed,
                ]);
            }
            await Promise.all(
                stored
                    .filter(({path, modifiedAt}) => indexed.get(path) !== modifiedAt)
                    .map(async ({path, modifiedAt}) => {
                        const text = await readFile(join(documentsDir, path), 'utf8').catch(
                            () => undefined,
                        );
                        if (text != undefined) {
                            await query(
                                'INSERT INTO office_vir.markdown_links (path, modified_at, linked_paths) VALUES ($1, $2, $3) ON CONFLICT (path) DO UPDATE SET modified_at = EXCLUDED.modified_at, linked_paths = EXCLUDED.linked_paths',
                                [
                                    path,
                                    modifiedAt,
                                    findLinkedPaths({
                                        text,
                                        documentName: path,
                                    }),
                                ],
                            );
                        }
                    }),
            );
        },
        /**
         * The indexed documents with a link to `path` or into the folder `path`, and the ones with
         * any link that are themselves `path` or inside it. A link may spell `path` in any letter
         * case, which the database can't compare the way `isPathWithin` does.
         */
        async findDocumentsAffectedByMove(path: string) {
            return (
                await query<{path: string; linked_paths: string[]}>(
                    'SELECT path, linked_paths FROM office_vir.markdown_links WHERE cardinality(linked_paths) > 0 ORDER BY path',
                )
            )
                .filter((row) => {
                    return [
                        row.path,
                        ...row.linked_paths,
                    ].some((candidate) => {
                        return isPathWithin({
                            path: candidate,
                            parent: path,
                        });
                    });
                })
                .map((row) => row.path);
        },
    };
}

export type MarkdownLinkIndex = Awaited<ReturnType<typeof createMarkdownLinkIndex>>;

/**
 * Rewrites the links of each of `documentNames`, the names they had before the file or folder
 * `from` moved to `to`, so that they still reach their files. Call after the move. A document open
 * in an editor is edited there, so its editors see the change and their typing is kept.
 */
export async function rewriteMovedLinks({
    documentNames,
    from,
    to,
    documentsDir,
    markdownSessions,
}: Readonly<{
    documentNames: ReadonlyArray<string>;
    from: string;
    to: string;
    documentsDir: string;
    markdownSessions: MarkdownSessions;
}>) {
    await Promise.all(
        documentNames.map(async (documentName) => {
            const movedDocumentName = findMovedPath({
                path: documentName,
                from,
                to,
            });
            function findEdits(text: string) {
                return findMovedLinkEdits({
                    text,
                    documentName,
                    from,
                    to,
                });
            }
            try {
                if (await markdownSessions.edit(movedDocumentName, findEdits)) {
                    return;
                }
                const filePath = join(documentsDir, movedDocumentName);
                const text = await readFile(filePath, 'utf8');
                const edits = findEdits(text);
                if (edits.length) {
                    await replaceFile({
                        filePath,
                        contents: applyTextEdits(text, edits),
                    });
                }
            } catch (error) {
                /** The move itself is done, so one document that can't be rewritten doesn't fail it. */
                log.error(error);
            }
        }),
    );
}
