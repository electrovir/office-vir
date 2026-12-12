// cspell:words sdkjs libfont
import {HttpMethod, HttpStatus, type SelectFrom} from '@augment-vir/common';
import {convertDuration} from 'date-vir';
import {open} from 'node:fs/promises';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';
import type {RouteContext} from './app-route.js';

const editorAssets = [
    {
        path: /^\/sdkjs\/(?:word|cell|slide)\/sdk-all(?:-min)?\.js$/u,
        contentType: 'text/javascript',
    },
    {
        path: /^\/sdkjs\/common\/Charts\/ChartStyles\.js$/u,
        contentType: 'text/javascript',
    },
    {
        path: /^\/sdkjs\/common\/libfont\/engine\/fonts\.wasm$/u,
        contentType: 'application/wasm',
    },
    {
        path: /^\/web-apps\/apps\/[a-z]+editor\/main\/app\.js$/u,
        contentType: 'text/javascript',
    },
    {
        path: /^\/web-apps\/apps\/[a-z]+editor\/main\/app\.css$/u,
        contentType: 'text/css',
    },
];

/** Whether the request accepts gzip. Also marks the response as varying by `Accept-Encoding`. */
export function acceptsGzip({
    request,
    response,
}: Readonly<SelectFrom<RouteContext, {request: true; response: true}>>) {
    response.setHeader('Vary', 'Accept-Encoding');
    return request.headers['accept-encoding']
        ?.split(',')
        .some((encoding) => encoding.trim().toLowerCase() === 'gzip');
}

/** Streams the large, versioned editor bundles. DocService handles other files and range requests. */
export async function serveEditorAsset(
    {
        request,
        response,
        url,
    }: Readonly<SelectFrom<RouteContext, {request: true; response: true; url: true}>>,
    vendorDir: string,
) {
    const asset = editorAssets.find(({path}) => path.test(url.pathname));
    if (
        request.method !== HttpMethod.Get ||
        request.headers.range ||
        !asset ||
        !acceptsGzip({
            request,
            response,
        })
    ) {
        return false;
    }

    const file = await open(join(vendorDir, url.pathname)).catch(() => undefined);
    if (!file) {
        return false;
    }
    const maxAge = convertDuration(
        {
            days: 365,
        },
        {
            seconds: true,
        },
    );
    response.writeHead(HttpStatus.Ok, {
        'content-type': asset.contentType,
        'content-encoding': 'gzip',
        'cache-control': `private, max-age=${maxAge.seconds}, immutable`,
    });
    await pipeline(
        file.createReadStream(),
        createGzip({
            level: 3,
        }),
        response,
    );
    return true;
}
