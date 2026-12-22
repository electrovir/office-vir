/**
 * The same text for every spelling of `path` that names the same file, since office-vir ignores
 * letter case on every disk. Only for comparing: show, store, and open the path itself.
 *
 * Lower case first, then upper case, because some letters only match after both, such as `ẞ` and
 * `ss`. `normalize` then matches an accented letter with the same letter followed by a separate
 * accent, as macOS does.
 */
function toPathKey(path: string) {
    return path.toLowerCase().toUpperCase().normalize();
}

/**
 * The one of `paths` that `path` names in any letter case, or `undefined`. When several differ only
 * by case, which a case-sensitive disk allows, the exact one wins, so that each stays reachable.
 */
export function findPathSpelling({
    path,
    paths,
}: Readonly<{path: string; paths: ReadonlyArray<string>}>) {
    const key = toPathKey(path);
    return paths.includes(path)
        ? path
        : paths.toSorted().find((candidate) => toPathKey(candidate) === key);
}

/** Whether `path` is the file or folder `parent`, or inside that folder, in any letter case. */
export function isPathWithin({path, parent}: Readonly<{path: string; parent: string}>) {
    return `${toPathKey(path)}/`.startsWith(`${toPathKey(parent)}/`);
}
