import {createArray} from '@augment-vir/common';

/** Every folder that `path` is inside of, outermost first. */
export function listParentFolders(path: string) {
    const names = path.split('/');
    return createArray(names.length - 1, (index) => names.slice(0, index + 1).join('/'));
}
