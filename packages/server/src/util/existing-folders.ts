import {stat} from 'node:fs/promises';

/** Keeps the folders that exist, in order. */
export async function filterExistingFolders(folders: ReadonlyArray<string>) {
    const existence = await Promise.all(
        folders.map(async (folder) => {
            return await stat(folder).then(
                (stats) => stats.isDirectory(),
                () => false,
            );
        }),
    );
    return folders.filter((folder, index) => existence[index]);
}
