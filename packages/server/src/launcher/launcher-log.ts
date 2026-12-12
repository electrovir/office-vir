import {convertByteSize} from '@augment-vir/common';
import {open} from 'node:fs/promises';
import {join} from 'node:path';
import {launcherLogFileName} from 'office-vir';
import {replaceFile} from '../util/replace-file.js';

const logLimit = convertByteSize(
    {
        megabytes: 5,
    },
    {
        bytes: true,
    },
).bytes;

export async function rotateLauncherLog(dataDir: string) {
    const filePath = join(dataDir, launcherLogFileName);
    const file = await open(filePath, 'r+');
    try {
        const {size} = await file.stat();
        if (size < logLimit) {
            return;
        }
        const {buffer, bytesRead} = await file.read(
            Buffer.alloc(logLimit),
            0,
            logLimit,
            size - logLimit,
        );
        /** Renaming the live file would leave both processes appending to the backup. */
        await replaceFile({
            filePath: `${filePath}.1`,
            contents: buffer.subarray(0, bytesRead),
            mode: 0o600,
        });
        /** Lines appended since the read are not in the backup, so truncating would lose them. */
        if ((await file.stat()).size === size) {
            await file.truncate();
        }
    } finally {
        await file.close();
    }
}
