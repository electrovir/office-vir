import {applyBrand, type Branded, removeDuplicates} from '@augment-vir/common';

/** What {@link toPathKey} gives. Its own type, so that a path can't be compared with a key. */
export type PathKey = Branded<string, 'path-key'>;

/**
 * The same text for every spelling of `path` that names the same file, since office-vir ignores
 * letter case on every disk. Only for comparing and looking up: show and open the path itself.
 *
 * Lower case first, then upper case, because some letters only match after both, such as `ẞ` and
 * `ss`. `normalize` then matches an accented letter with the same letter followed by a separate
 * accent, as macOS does.
 */
export function toPathKey(path: string) {
    return applyBrand<PathKey>(path.toLowerCase().toUpperCase().normalize());
}

/**
 * The one of `paths` that `path` names in any letter case, or `undefined`. When several differ only
 * by case, which a case-sensitive disk allows, every spelling names the first in order.
 */
export function findPathSpelling({
    path,
    paths,
}: Readonly<{path: string; paths: ReadonlyArray<string>}>) {
    const key = toPathKey(path);
    return paths.toSorted().find((candidate) => toPathKey(candidate) === key);
}

/**
 * The ones of `paths` that no request reaches, since {@link findPathSpelling} matches a requested
 * path one folder at a time: another path that differs only by letter case from them, or from a
 * folder they are in, comes first in order. `paths` must include every folder that holds one of
 * them.
 */
export function findShadowedPaths(paths: ReadonlyArray<string>): ReadonlySet<string> {
    const sortedPaths = paths.toSorted();
    const reachablePaths = new Set(removeDuplicates(sortedPaths, toPathKey));
    const shadowedPaths = new Set<string>();
    /**
     * A folder sorts before what is inside it, so checking only the immediate parent is enough.
     * Checking every parent of every path blocks the server for seconds when folders nest deeply.
     */
    sortedPaths.forEach((path) => {
        if (
            !reachablePaths.has(path) ||
            shadowedPaths.has(path.split('/').slice(0, -1).join('/'))
        ) {
            shadowedPaths.add(path);
        }
    });
    return shadowedPaths;
}

/** Whether `path` is the file or folder `parent`, or inside that folder, in any letter case. */
export function isPathWithin({path, parent}: Readonly<{path: string; parent: string}>) {
    return `${toPathKey(path)}/`.startsWith(`${toPathKey(parent)}/`);
}
