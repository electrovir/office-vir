// cspell:word nosniff
import {HttpStatus, type SelectFrom} from '@augment-vir/common';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {imageInsertRequestShape, type imageInsertShape} from '../library-api.js';
import {AppRoute, RouteAccess, type RouteContext, type RouteDefinition} from './app-route.js';
import {findFileExtension, type ImageContentType} from './document-formats.js';
import {readRemoteImage} from './remote-images.js';
import {readImage} from './requested-paths.js';
import {
    assertFile,
    buildDocumentUrl,
    readJsonRequest,
    sendJson,
    wrapFileErrors,
} from './route-helpers.js';

type ImageRoute = AppRoute.Image | AppRoute.RemoteImage | AppRoute.ImageInsert;

/**
 * The headers every image is served with. Users supply the images, so a browser is told to treat
 * one as nothing but the image its `content-type` names, and a browser that opens one as a page
 * runs none of its scripts and loads nothing for it. That is what makes an SVG safe to serve.
 */
function buildImageHeaders(contentType: ImageContentType) {
    return {
        'content-type': contentType,
        'x-content-type-options': 'nosniff',
        'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    };
}

/** Sends the image in the documents folder that `rawPath` names in any letter case. */
export async function sendImage({
    response,
    documentsDir,
    rawPath,
}: Readonly<SelectFrom<RouteContext, {response: true; documentsDir: true}> & {rawPath: string}>) {
    const {name, contentType} = await readImage({
        documentsDir,
        rawPath,
    });
    const filePath = join(documentsDir, name);
    await assertFile({
        name,
        filePath,
    });
    response.writeHead(HttpStatus.Ok, buildImageHeaders(contentType));
    await pipeline(createReadStream(filePath), response);
}

/** Shows the images in the documents folder, and the images of other sites, to the editors. */
export const imageRoutes = {
    /** An image in the documents folder, named by the `name` query parameter. */
    [AppRoute.Image]: {
        access: RouteAccess.Session,
        async handle({response, url, documentsDir}) {
            await sendImage({
                response,
                documentsDir,
                rawPath: url.searchParams.get('name') || '',
            });
        },
    },
    /** The image at the web address in the `url` query parameter, loaded by this server. */
    [AppRoute.RemoteImage]: {
        access: RouteAccess.Session,
        async handle({response, url, dataDir}) {
            const {contents, contentType} = await readRemoteImage({
                rawUrl: url.searchParams.get('url') || '',
                dataDir,
            });
            response.writeHead(HttpStatus.Ok, buildImageHeaders(contentType));
            response.end(contents);
        },
    },
    /**
     * Lets a Euro-Office editor insert an image from the documents folder: DocService loads the
     * image itself from `AppRoute.File`, and only at an address this server signed.
     */
    [AppRoute.ImageInsert]: {
        access: RouteAccess.Session,
        async handle({request, response, documentsDir, internalOrigin, authClient}) {
            const body = await readJsonRequest({
                request,
                shape: imageInsertRequestShape,
            });
            const {name} = await readImage({
                documentsDir,
                rawPath: body.name,
            });
            await wrapFileErrors(name, () => stat(join(documentsDir, name)));
            const insert = {
                c: body.command,
                images: [
                    {
                        fileType: findFileExtension(name).slice(1),
                        url: buildDocumentUrl({
                            route: AppRoute.File,
                            name,
                            origin: internalOrigin,
                        }),
                    },
                ],
            };
            sendJson(response, {
                ...insert,
                token: await authClient.signBrowserToken(insert),
            } satisfies typeof imageInsertShape.runtimeType);
        },
    },
} as const satisfies Record<ImageRoute, RouteDefinition>;
