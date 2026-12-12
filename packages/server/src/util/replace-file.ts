import {createUuidV4} from '@augment-vir/common';
import {open, rename, rm} from 'node:fs/promises';

/**
 * Same as `writeFile`, but writes to a sibling file first and renames it over `filePath`, so a
 * reader sees the old contents or the new ones, never a partial write. The contents are flushed to
 * disk before the rename, so a power loss can't leave `filePath` empty.
 */
export async function replaceFile({
    filePath,
    contents,
    mode,
}: Readonly<{filePath: string; contents: string | Uint8Array; mode?: number | undefined}>) {
    const temporaryPath = `${filePath}.${createUuidV4()}.tmp`;
    try {
        const handle = await open(temporaryPath, 'wx', mode);
        try {
            await handle.writeFile(contents);
            await handle.sync();
        } finally {
            await handle.close();
        }
        await rename(temporaryPath, filePath);
    } catch (error) {
        await rm(temporaryPath, {
            force: true,
        });
        throw error;
    }
}
