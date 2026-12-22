import {check} from '@augment-vir/assert';
import {createArray, removeDuplicates, wrapInTry} from '@augment-vir/common';
import {buildUrl, UrlEncoding} from 'url-vir';
import {AppRoute} from './server/app-route.js';
import {isPathWithin} from './util/path-key.js';

/** The folders that hold the document or image `name`, outermost first. */
function splitFolder(name: string) {
    return name.split('/').slice(0, -1);
}

function buildRoute(route: AppRoute, search: Readonly<Record<string, string>>) {
    return buildUrl(
        route,
        {
            pathname: route,
            search,
        },
        {
            encoding: UrlEncoding.Encode,
        },
    ).href;
}

/**
 * The path, within the documents folder, of the file that the markdown document `documentName`
 * names as `source`: relative to the document's own folder like any markdown viewer reads it, or to
 * the documents folder itself when it starts with a slash.
 */
export function resolveLinkedPath({
    source,
    documentName,
}: Readonly<{source: string; documentName: string}>) {
    return [
        ...(source.startsWith('/') ? [] : splitFolder(documentName)),
        ...(source.split(/[?#]/)[0] || '').split('/').map((segment) => {
            return wrapInTry(() => decodeURIComponent(segment), {
                fallbackValue: segment,
            });
        }),
    ]
        .reduce<ReadonlyArray<string>>((path, segment) => {
            if (segment === '..') {
                return path.slice(0, -1);
            }
            return !segment || segment === '.'
                ? path
                : [
                      ...path,
                      segment,
                  ];
        }, [])
        .join('/');
}

/**
 * Where a browser loads the image that the markdown document `documentName` names as `source`,
 * always on this server: an image of another site goes through `AppRoute.RemoteImage`, and a
 * {@link resolveLinkedPath path} is read from the documents folder. `data:` images are left as they
 * are.
 */
export function buildImageUrl({
    source,
    documentName,
}: Readonly<{source: string; documentName: string}>) {
    if (/^data:image\//i.test(source)) {
        return source;
    } else if (/^(?:https?:)?\/\//i.test(source)) {
        return buildRoute(AppRoute.RemoteImage, {
            url: source.startsWith('//') ? `https:${source}` : source,
        });
    } else {
        return buildRoute(AppRoute.Image, {
            name: resolveLinkedPath({
                source,
                documentName,
            }),
        });
    }
}

/**
 * What the markdown document `documentName` writes between the parentheses of `[]()` or `![]()` to
 * reach the file `linkedName`: its path relative to the document's own folder, so that the two can
 * move together and other markdown viewers find the file too.
 */
export function buildLinkReference({
    linkedName,
    documentName,
}: Readonly<{linkedName: string; documentName: string}>) {
    const folder = splitFolder(documentName);
    const linked = linkedName.split('/');
    const firstDifference = folder.findIndex((segment, index) => segment !== linked[index]);
    const sharedCount = firstDifference === -1 ? folder.length : firstDifference;
    return [
        ...createArray(folder.length - sharedCount, () => '..'),
        ...linked.slice(sharedCount).map((segment) => {
            /** `encodeURIComponent` leaves parentheses, which would end the markdown link early. */
            return encodeURIComponent(segment).replaceAll('(', '%28').replaceAll(')', '%29');
        }),
    ].join('/');
}

/** One change to a text: `remove` characters taken out at `index`, and `insert` put there. */
export type TextEdit = {
    index: number;
    remove: number;
    insert: string;
};

/**
 * Each inline markdown link or image, `[text](destination)` or `![alt](destination)`, in `text`
 * whose destination is a path. Reference-style links and HTML tags are not found.
 */
function findPathLinks(text: string) {
    return [
        ...text.matchAll(
            /(?<opening>\]\(\s*)(?<destination><[^>\n]*>|(?:[^\s()<>]|\([^\s()<>]*\))+)/g,
        ),
    ]
        .map((match) => {
            const destination = match.groups?.destination || '';
            return {
                index: match.index + (match.groups?.opening || '').length,
                destination,
                source: destination.startsWith('<') ? destination.slice(1, -1) : destination,
            };
        })
        .filter(({source}) => {
            /** Not an address with a scheme, another site, or a place within the document itself. */
            return source && !/^(?:[a-z][\d+.a-z-]*:|\/\/|[#?])/i.test(source);
        });
}

/**
 * The {@link resolveLinkedPath path} of each file that the markdown document `documentName` links to
 * or shows as an image.
 */
export function findLinkedPaths({
    text,
    documentName,
}: Readonly<{text: string; documentName: string}>) {
    return removeDuplicates(
        findPathLinks(text).map(({source}) => {
            return resolveLinkedPath({
                source,
                documentName,
            });
        }),
    );
}

/**
 * Where `path` is once the file or folder `from` has moved to `to`. A link may spell `from` in any
 * letter case.
 */
export function findMovedPath({
    path,
    from,
    to,
}: Readonly<{path: string; from: string; to: string}>) {
    return isPathWithin({
        path,
        parent: from,
    })
        ? [
              to,
              /** By folder, since a name can have another length in another letter case. */
              ...path.split('/').slice(from.split('/').length),
          ].join('/')
        : path;
}

/**
 * The edits to `text`, last one first so that each leaves the indexes of the ones after it alone,
 * that keep its links and images reaching their files once the file or folder `from` has moved to
 * `to`. `documentName` is the markdown document's name before the move, and it may be among what
 * moved. A link that still reaches its file is left as it was written.
 */
export function findMovedLinkEdits({
    text,
    documentName,
    from,
    to,
}: Readonly<{text: string; documentName: string; from: string; to: string}>) {
    const movedDocumentName = findMovedPath({
        path: documentName,
        from,
        to,
    });
    return findPathLinks(text)
        .toReversed()
        .map(({index, destination, source}) => {
            const linkedPath = resolveLinkedPath({
                source,
                documentName,
            });
            const isRooted = source.startsWith('/');
            const reference = buildLinkReference({
                linkedName: findMovedPath({
                    path: linkedPath,
                    from,
                    to,
                }),
                documentName: isRooted ? '' : movedDocumentName,
            });
            /** The path from the document, or the documents folder, to the file has not changed. */
            if (
                reference ===
                buildLinkReference({
                    linkedName: linkedPath,
                    documentName: isRooted ? '' : documentName,
                })
            ) {
                return undefined;
            }
            return {
                index,
                remove: destination.length,
                insert: [
                    isRooted ? '/' : '',
                    reference,
                    /[?#].*/.exec(source)?.[0] || '',
                ].join(''),
            };
        })
        .filter(check.isTruthy);
}

/** `text` after `edits`, which must be ordered last one first. */
export function applyTextEdits(text: string, edits: ReadonlyArray<Readonly<TextEdit>>) {
    return edits.reduce((edited, {index, remove, insert}) => {
        return `${edited.slice(0, index)}${insert}${edited.slice(index + remove)}`;
    }, text);
}
