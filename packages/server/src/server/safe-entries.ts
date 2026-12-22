import {readdir} from 'node:fs/promises';
import {join, relative} from 'node:path';
import {findShadowedPaths} from '../util/path-key.js';
import {findSafePath} from './document-formats.js';

/**
 * Every file and folder at any depth of `documentsDir` that has a {@link findSafePath safe path}.
 * The ones that are {@link findShadowedPaths shadowed} can't be opened, but still move with their
 * folder.
 */
export async function listSafeEntries(documentsDir: string) {
    const entries = (
        await readdir(documentsDir, {
            recursive: true,
            withFileTypes: true,
        })
    )
        .map((entry) => {
            return {
                entry,
                path: relative(documentsDir, join(entry.parentPath, entry.name)),
            };
        })
        .filter(({path}) => findSafePath(path));
    const shadowedPaths = findShadowedPaths(entries.map(({path}) => path));
    return entries.map((safeEntry) => {
        return {
            ...safeEntry,
            isShadowed: shadowedPaths.has(safeEntry.path),
        };
    });
}
