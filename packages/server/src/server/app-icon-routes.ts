import {HttpStatus} from '@augment-vir/common';
import {readFile} from 'node:fs/promises';
import {buildIconFilePath, IconFile} from '../file-paths.js';
import {AppRoute, RouteAccess, type RouteDefinition} from './app-route.js';
import {ImageContentType} from './document-formats.js';

/** Public, because browsers fetch these without the session cookie when installing the app. */
export const appIconRoutes = {
    [AppRoute.Manifest]: {
        access: RouteAccess.Public,
        handle({response}) {
            response.writeHead(HttpStatus.Ok, {
                'content-type': 'application/manifest+json',
            });
            response.end(
                JSON.stringify({
                    name: 'office-vir',
                    start_url: AppRoute.List,
                    display: 'standalone',
                    icons: [
                        {
                            src: AppRoute.AppIcon,
                            sizes: '512x512',
                            type: ImageContentType.Png,
                        },
                    ],
                }),
            );
        },
    },
    [AppRoute.AppIcon]: {
        access: RouteAccess.Public,
        async handle({response}) {
            const icon = await readFile(buildIconFilePath(IconFile.AppIcon));
            response.writeHead(HttpStatus.Ok, {
                'content-type': ImageContentType.Png,
            });
            response.end(icon);
        },
    },
} as const satisfies Record<AppRoute.Manifest | AppRoute.AppIcon, RouteDefinition>;
