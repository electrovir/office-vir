import {readdir} from 'node:fs/promises';
import {join, relative} from 'node:path';
import {findSafePath} from './document-formats.js';

/** Every file and folder at any depth of `documentsDir` that has a {@link findSafePath safe path}. */
export async function listSafeEntries(documentsDir: string) {
    return (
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
}
