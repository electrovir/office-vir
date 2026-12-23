import {check} from '@augment-vir/assert';
import {removePrefix, removeSuffix} from '@augment-vir/common';
import {AppRoute} from './server/app-route.js';

const documentPathPrefix = removeSuffix({
    value: AppRoute.Document,
    suffix: ':documentId',
});

/** The path of the page that opens the file with the id `fileId`, which it keeps when it moves. */
export function buildDocumentPath(fileId: string) {
    return `${documentPathPrefix}${fileId}`;
}

/** The file id in a path from {@link buildDocumentPath}, or `undefined` for any other path. */
export function findDocumentId(pathname: string) {
    const fileId = removePrefix({
        value: pathname,
        prefix: documentPathPrefix,
    });
    return fileId !== pathname && check.isUuid(fileId) ? fileId.toLowerCase() : undefined;
}
