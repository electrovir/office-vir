import {check} from '@augment-vir/assert';
import {wrapInTry} from '@augment-vir/common';
import {SpaRouter} from 'spa-router-vir';
import {appPageTitles} from '../app-pages.js';
import {type AppPageRoute, AppRoute} from '../server/app-route.js';

type FolderSearch =
    | {
          /** Still URI encoded, since `SpaRouter` neither encodes nor decodes search values. */
          folder: [string];
      }
    | undefined;

function toPaths(page: AppPageRoute) {
    return page.split('/').filter(check.isTruthy);
}

function findPage(paths: ReadonlyArray<string>) {
    const pathname = `/${paths.join('/')}`;
    return check.isKeyOf(pathname, appPageTitles) ? pathname : undefined;
}

/** A hand edited URL can hold a `%` that `decodeURIComponent` throws on. */
function isDecodable(value: string) {
    return wrapInTry(() => !!decodeURIComponent(value), {
        fallbackValue: false,
    });
}

/**
 * Keeps the open page in the URL's path and the home page's open folder in its `folder` search
 * param, where `''` is the documents folder itself. `onRouteChange` fires right away with the URL's
 * page and folder, then on every change, including the browser's back and forward buttons. A page
 * that `isPageShown` refuses goes to the home page instead.
 */
export function createAppRouter({
    isPageShown,
    onRouteChange,
}: Readonly<{
    isPageShown: (page: AppPageRoute) => boolean;
    onRouteChange: (route: {page: AppPageRoute; folder: string}) => void;
}>) {
    const router = new SpaRouter<string[], FolderSearch>({
        sanitizeRoute({paths, search}) {
            const requestedPage = findPage(paths);
            const page =
                requestedPage && isPageShown(requestedPage) ? requestedPage : AppRoute.List;
            const folder = page === AppRoute.List ? search?.folder?.[0] : undefined;
            return {
                paths: toPaths(page),
                /**
                 * Not re-encoded: browsers also encode characters that `encodeURIComponent` leaves
                 * alone, such as `'`, so the URL would never match its sanitized route.
                 */
                search:
                    folder && isDecodable(folder)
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
    router.listen(true, ({paths, search}) => {
        onRouteChange({
            page: findPage(paths) || AppRoute.List,
            folder: search ? decodeURIComponent(search.folder[0]) : '',
        });
    });

    return {
        goToFolder(folder: string) {
            router.setRoute({
                paths: toPaths(AppRoute.List),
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
        /**
         * Goes to `page` without loading it from the server. Leaves a click that asks for a new tab
         * or window to the browser.
         */
        followLink(event: MouseEvent, page: AppPageRoute) {
            router.setRouteOnDirectNavigation(
                {
                    paths: toPaths(page),
                    search: undefined,
                },
                event,
            );
        },
        destroy() {
            router.destroy();
        },
    };
}
