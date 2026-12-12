import {replaceExtension} from '@augment-vir/common';
import {readFile} from 'node:fs/promises';

/** The certificate at `httpsCertPath` and its key, which is the `.key` file beside it. */
export async function readHttpsCertificate(httpsCertPath: string) {
    return {
        cert: await readFile(httpsCertPath),
        key: await readFile(
            replaceExtension({
                path: httpsCertPath,
                newExtension: '.key',
            }),
        ),
    };
}
