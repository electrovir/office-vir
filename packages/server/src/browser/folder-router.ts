import {removePrefix, wrapInTry} from '@augment-vir/common';
import {SpaRouter} from 'spa-router-vir';
import {AppRoute} from '../server/app-route.js';

type FolderSearch =
    | {
          /** Still URI encoded, since `SpaRouter` neither encodes nor decodes search values. */
          folder: [string];
      }
    | undefined;

function decodeFolder(search: Readonly<FolderSearch>) {
    return search ? decodeURIComponent(search.folder[0]) : '';
}

/**
 * Keeps the home page's open folder in the URL's `folder` search param, where `''` is the documents
 * folder itself. `onFolderChange` fires right away with the URL's folder, then on every change,
 * including the browser's back and forward buttons.
 */
export function createFolderRouter({
    onFolderChange,
}: Readonly<{
    onFolderChange: (folder: string) => void;
}>) {
    const router = new SpaRouter<[], FolderSearch>({
        basePath: removePrefix({
            value: AppRoute.List,
            prefix: '/',
        }),
        sanitizeRoute({search}) {
            const folder = search?.folder?.[0];
            /** A hand edited URL can hold a `%` that `decodeURIComponent` throws on. */
            const isReadable =
                !!folder &&
                wrapInTry(() => !!decodeURIComponent(folder), {
                    fallbackValue: false,
                });
            return {
                paths: [],
                /**
                 * Not re-encoded: browsers also encode characters that `encodeURIComponent` leaves
                 * alone, such as `'`, so the URL would never match its sanitized route.
                 */
                search: isReadable
                    ? {
                          folder: [
                              folder,
                          ],
                      }
                    : undefined,
                hash: undefined,
            };
        },
    });
    router.listen(true, ({search}) => {
        onFolderChange(decodeFolder(search));
    });

    return {
        goToFolder(folder: string) {
            router.setRoute({
                search: folder
                    ? {
                          folder: [
                              /** Browsers encode a `'` too, and the router compares URLs as text. */
                              encodeURIComponent(folder).replaceAll("'", '%27'),
                          ],
                      }
                    : undefined,
            });
        },
        destroy() {
            router.destroy();
        },
    };
}
