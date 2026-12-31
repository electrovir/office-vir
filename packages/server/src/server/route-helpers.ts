import {
    HttpMethod,
    HttpStatus,
    type PartialWithUndefined,
    type SelectFrom,
    wrapInTry,
} from '@augment-vir/common';
import {stat} from 'node:fs/promises';
import type {IncomingMessage, ServerResponse} from 'node:http';
import {buffer} from 'node:stream/consumers';
import {checkValidShape, type Shape} from 'object-shape-tester';
import {hasErrorCode} from 'office-vir';
import {limitByteSize} from 'update-vir';
import {buildUrl, parseUrl, UrlEncoding} from 'url-vir';
import {type AppRoute, RequestError} from './app-route.js';

/**
 * Same as `operation`, but its file system errors that come from the request, such as a name that
 * is taken, become {@link RequestError}s that name `path`.
 */
export async function wrapFileErrors<T>(path: string, operation: () => Promise<T>) {
    try {
        return await operation();
    } catch (error) {
        if (hasErrorCode(error, 'EEXIST')) {
            throw new RequestError({
                status: HttpStatus.Conflict,
                message: `'${path}' already exists.`,
            });
        } else if (hasErrorCode(error, 'ENOENT')) {
            throw new RequestError({
                status: HttpStatus.NotFound,
                message: `'${path}' or its folder does not exist.`,
            });
        } else {
            throw error;
        }
    }
}

/** Refuses with a 404 unless `filePath`, which the request named `name`, is a file. */
export async function assertFile({
    name,
    filePath,
}: Readonly<{
    name: string;
    filePath: string;
}>) {
    if (!(await wrapFileErrors(name, () => stat(filePath))).isFile()) {
        throw new RequestError({
            status: HttpStatus.NotFound,
            message: `'${name}' is not a file.`,
        });
    }
}

export function assertPost(request: Readonly<SelectFrom<IncomingMessage, {method: true}>>) {
    if (request.method !== HttpMethod.Post) {
        throw new RequestError({
            status: HttpStatus.MethodNotAllowed,
            message: 'Only POST is allowed.',
        });
    }
}

/** The JSON body of a POST `request`, or a 400 when it doesn't match `shape`. */
export async function readJsonRequest<Definition>({
    request,
    shape,
}: Readonly<{request: IncomingMessage; shape: Shape<Definition>}>) {
    assertPost(request);
    const text = (
        await buffer(
            limitByteSize({
                chunks: request,
                maxSize: {
                    kilobytes: 64,
                },
                tooLargeMessage: 'The request is too large.',
            }),
        )
    ).toString();
    const body: unknown = wrapInTry(() => JSON.parse(text), {
        fallbackValue: undefined,
    });
    if (!checkValidShape(body, shape)) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: 'The request is malformed.',
        });
    }
    return body;
}

export function sendJson(response: ServerResponse, body: unknown) {
    response.writeHead(HttpStatus.Ok, {
        'content-type': 'application/json',
    });
    response.end(JSON.stringify(body));
}

/** The URL of `route` for the document `name`, on `origin`. */
export function buildDocumentUrl({
    route,
    origin,
    ...search
}: Readonly<
    {
        route: AppRoute;
        name: string;
        origin: string;
    } & PartialWithUndefined<{
        /** The id the document had when its editor opened. */
        fileId: string;
    }>
>) {
    return buildUrl(
        origin,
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
 * Fetches a file that DocService links. DocService links its files on whichever host and protocol
 * it was reached on, but serves them from this same process, so only the path and query are kept.
 */
export async function fetchDocServiceFile({
    fileUrl,
    internalOrigin,
    signal,
}: Readonly<{fileUrl: string; internalOrigin: string; signal: AbortSignal}>) {
    const url = parseUrl(fileUrl);
    return await fetch(
        buildUrl(internalOrigin, {
            pathname: url.pathname,
            search: url.search,
        }).href,
        {
            signal,
        },
    );
}
