import {check} from '@augment-vir/assert';
import {HttpStatus, type SelectFrom} from '@augment-vir/common';
import {stat} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {SaveRefusal} from '../save-refusal.js';
import {userRoles} from '../user-role.js';
import {findPathSpelling, toPathKey} from '../util/path-key.js';
import {type AccessGrant, RequestError, type RouteAccess, type RouteContext} from './app-route.js';
import {listSafeEntries} from './safe-entries.js';
import {listUsers} from './users.js';

type FileUser = Readonly<
    AccessGrant[RouteAccess.Session] & SelectFrom<RouteContext, {fileRecords: true}>
>;

/**
 * Which of `paths`, all of the documents folder's entries, the user may not change. A folder that
 * holds anything they may not change is one of them, since moving or trashing it would change that
 * too.
 */
export async function findReadOnlyPaths({
    paths,
    userName,
    userRole,
    fileRecords,
}: FileUser & Readonly<{paths: ReadonlyArray<string>}>): Promise<ReadonlySet<string>> {
    if (userRoles[userRole].canModifyEveryFile) {
        return new Set();
    }
    const createdKeys = new Set(await fileRecords.listPathKeysCreatedBy(userName));
    const readOnlyPaths = new Set<string>();
    /** In reverse order, what is inside a folder comes before it, so each only marks its parent. */
    paths
        .toSorted()
        .toReversed()
        .forEach((path) => {
            if (readOnlyPaths.has(path) || !createdKeys.has(toPathKey(path))) {
                readOnlyPaths.add(path);
                readOnlyPaths.add(dirname(path));
            }
        });
    /** The documents folder itself. */
    readOnlyPaths.delete('.');
    return readOnlyPaths;
}

/** Whether the user may change the document or folder that `path` names in any letter case. */
export async function canModifyPath({
    path,
    documentsDir,
    ...user
}: FileUser & Readonly<SelectFrom<RouteContext, {documentsDir: true}> & {path: string}>) {
    if (userRoles[user.userRole].canModifyEveryFile) {
        return true;
    }
    const paths = (await listSafeEntries(documentsDir)).map((entry) => entry.path);
    const listedPath = findPathSpelling({
        path,
        paths,
    });
    return (
        !!listedPath &&
        !(
            await findReadOnlyPaths({
                ...user,
                paths,
            })
        ).has(listedPath)
    );
}

/** Refuses with a 403 unless the user may change the document or folder `path`. */
export async function assertCanModifyPath(params: Parameters<typeof canModifyPath>[0]) {
    if (!(await canModifyPath(params))) {
        throw new RequestError({
            status: HttpStatus.Forbidden,
            message: `You can only change files you created, and '${params.path}' is not one or holds others.`,
        });
    }
}

/**
 * Why an editor that opened `path` while its id was `fileId` may not save it now, or `undefined`
 * when it may. Asked on every save, since the file or its editors' roles can change while it is
 * open.
 */
export async function findSaveRefusal({
    path,
    fileId,
    editorNames,
    dataDir,
    documentsDir,
    fileRecords,
}: Readonly<
    SelectFrom<RouteContext, {dataDir: true; documentsDir: true; fileRecords: true}> & {
        path: string;
        fileId: string;
        /**
         * Everyone editing the file, one of whom must be allowed to change it. `undefined` when no
         * user's edits are being saved.
         */
        editorNames: ReadonlyArray<string> | undefined;
    }
>) {
    const isFile = await stat(join(documentsDir, path)).then(
        (stats) => stats.isFile(),
        () => false,
    );
    if (!isFile || (await fileRecords.findId(path)) !== fileId) {
        return SaveRefusal.FileGone;
    } else if (!editorNames) {
        return undefined;
    }
    const canModify = await Promise.all(
        (await listUsers(dataDir))
            .filter(({userName}) => editorNames.includes(userName))
            .map(async (user) => {
                return await canModifyPath({
                    ...user,
                    path,
                    documentsDir,
                    fileRecords,
                });
            }),
    );
    return canModify.some(check.isTrue) ? undefined : SaveRefusal.NoPermission;
}
