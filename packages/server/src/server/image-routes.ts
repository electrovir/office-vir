// cspell:word nosniff outputtype
import {HttpStatus, type SelectFrom} from '@augment-vir/common';
import {convertDuration} from 'date-vir';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {checkValidShape, defineShape} from 'object-shape-tester';
import {buildUrl, parseUrl} from 'url-vir';
import {imageInsertRequestShape, type imageInsertShape} from '../library-api.js';
import {
    AppRoute,
    RequestError,
    RouteAccess,
    type RouteContext,
    type RouteDefinition,
} from './app-route.js';
import {Editor, findFileExtension, ImageContentType} from './document-formats.js';
import {readRemoteImage} from './remote-images.js';
import {readDocumentFromUrl, readImage} from './requested-paths.js';
import {
    assertFile,
    buildDocumentUrl,
    readJsonRequest,
    sendJson,
    wrapFileErrors,
} from './route-helpers.js';

type ImageRoute = AppRoute.Image | AppRoute.RemoteImage | AppRoute.ImageInsert | AppRoute.Thumbnail;

/** What DocService's `/converter` answers. */
const conversionShape = defineShape({
    endConvert: false,
    fileUrl: '',
});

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
    /**
     * A picture of the first page of the Euro-Office document named by the `name` query parameter,
     * drawn by DocService's converter. DocService keeps each conversion by its key, so a file is
     * only drawn again once it changes.
     */
    [AppRoute.Thumbnail]: {
        access: RouteAccess.Session,
        async handle({
            request,
            response,
            url,
            documentsDir,
            internalOrigin,
            authClient,
            fileRecords,
        }) {
            const {name, format} = await readDocumentFromUrl({
                documentsDir,
                url,
            });
            const fileId = await fileRecords.findId(name);
            if (format.editor !== Editor.EuroOffice || !fileId) {
                throw new RequestError({
                    status: HttpStatus.NotFound,
                    message: `${name} has no thumbnail.`,
                });
            }
            const {mtimeMs} = await wrapFileErrors(name, () => stat(join(documentsDir, name)));
            const conversion = {
                async: false,
                filetype: findFileExtension(name).slice(1),
                outputtype: 'png',
                key: `thumbnail-${fileId}-${Math.trunc(mtimeMs)}`,
                url: buildDocumentUrl({
                    route: AppRoute.File,
                    name,
                    origin: internalOrigin,
                }),
                thumbnail: {
                    /** Keeps the page's aspect ratio inside `width` by `height`. */
                    aspect: 1,
                    first: true,
                    width: 400,
                    height: 400,
                },
            };
            const timeout = AbortSignal.timeout(
                convertDuration(
                    {
                        minutes: 1,
                    },
                    {
                        milliseconds: true,
                    },
                ).milliseconds,
            );
            /**
             * This server routes `/converter` like any other DocService request, which needs the
             * session of the user asking.
             */
            const converterResponse = await fetch(
                buildUrl(internalOrigin, {
                    pathname: '/converter',
                }).href,
                {
                    method: 'POST',
                    headers: {
                        accept: 'application/json',
                        'content-type': 'application/json',
                        cookie: request.headers.cookie || '',
                    },
                    body: JSON.stringify({
                        ...conversion,
                        token: await authClient.signBrowserToken(conversion),
                    }),
                    signal: timeout,
                },
            );
            const converted: unknown = converterResponse.ok
                ? await converterResponse.json()
                : undefined;
            if (!checkValidShape(converted, conversionShape) || !converted.endConvert) {
                throw new RequestError({
                    status: HttpStatus.BadGateway,
                    message: `Drawing a thumbnail of ${name} failed.`,
                });
            }
            /** DocService links the result on the host it was reached on, which is this process. */
            const thumbnailUrl = parseUrl(converted.fileUrl);
            const thumbnail = await fetch(
                buildUrl(internalOrigin, {
                    pathname: thumbnailUrl.pathname,
                    search: thumbnailUrl.search,
                }).href,
                {
                    signal: timeout,
                },
            );
            if (!thumbnail.ok || !thumbnail.body) {
                throw new RequestError({
                    status: HttpStatus.BadGateway,
                    message: `Loading the thumbnail of ${name} failed with ${thumbnail.status}.`,
                });
            }
            response.writeHead(HttpStatus.Ok, {
                ...buildImageHeaders(ImageContentType.Png),
                'cache-control': 'private, no-cache',
            });
            await pipeline(thumbnail.body, response);
        },
    },
} as const satisfies Record<ImageRoute, RouteDefinition>;
