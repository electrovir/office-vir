import {check} from '@augment-vir/assert';
import {type AnyByteSize, HttpStatus, type PartialWithUndefined} from '@augment-vir/common';
import {type AnyDuration, convertDuration} from 'date-vir';
import {createHash} from 'node:crypto';
import {mkdir, readdir, readFile, rm, stat} from 'node:fs/promises';
import {get as httpGet, type IncomingMessage} from 'node:http';
import {get as httpsGet} from 'node:https';
import {join} from 'node:path';
import {buffer} from 'node:stream/consumers';
import {type RequestFilteringAgentOptions, useAgent} from 'request-filtering-agent';
import {limitByteSize} from 'update-vir';
import {toValidUrl} from 'url-vir';
import {DataEntry} from '../file-paths.js';
import {replaceFile} from '../util/replace-file.js';
import {RequestError} from './app-route.js';
import {maxImageSize} from './document-formats.js';
import {sniffImageContentType} from './image-content.js';

/** How long a remote image is served from the cache before it is loaded again. */
const cacheAge = {
    milliseconds: 86_400_000,
} as const satisfies AnyDuration;

/** The most the cached remote images may take up together. */
const maxCacheSize = {
    bytes: 500_000_000,
} as const satisfies AnyByteSize;

const maxRedirects = 5;

const redirectStatuses: ReadonlyArray<number | undefined> = [
    HttpStatus.MovedPermanently,
    HttpStatus.Found,
    HttpStatus.SeeOther,
    HttpStatus.TemporaryRedirect,
    HttpStatus.PermanentRedirect,
];

type DownloadParams = Readonly<{
    url: string;
    signal: AbortSignal;
    agentOptions: RequestFilteringAgentOptions | undefined;
}>;

/** `rawUrl` as a full `http` or `https` address, or a 400. */
function readHttpUrl(rawUrl: string) {
    const url = toValidUrl(rawUrl);
    if (!url || !/^https?:\/\//i.test(url)) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: `'${rawUrl}' is not a web address.`,
        });
    }
    return url;
}

function requestUrl({url, signal, agentOptions}: DownloadParams) {
    return new Promise<IncomingMessage>((resolve, reject) => {
        (url.startsWith('https:') ? httpsGet : httpGet)(
            url,
            {
                /** Refuses every address that is private or local, on each connection it makes. */
                agent: useAgent(url, agentOptions),
                signal,
                headers: {
                    accept: 'image/*',
                },
            },
            resolve,
        ).on('error', reject);
    });
}

/**
 * The answer of `url`, or of wherever it redirects to. Each redirect is a new request through the
 * filtering agent, so a public address can't redirect to a private one. The return type is written
 * out because the function is recursive.
 */
async function followRedirects({
    redirectsLeft,
    ...params
}: DownloadParams & Readonly<{redirectsLeft: number}>): Promise<IncomingMessage> {
    const response = await requestUrl(params);
    if (!redirectStatuses.includes(response.statusCode) || !response.headers.location) {
        return response;
    }
    response.destroy();
    if (!redirectsLeft) {
        throw new Error(`'${params.url}' redirects too many times.`);
    }
    return await followRedirects({
        ...params,
        url: readHttpUrl(new URL(response.headers.location, params.url).href),
        redirectsLeft: redirectsLeft - 1,
    });
}

async function downloadImage(params: DownloadParams) {
    try {
        const response = await followRedirects({
            ...params,
            redirectsLeft: maxRedirects,
        });
        if (response.statusCode !== HttpStatus.Ok) {
            response.destroy();
            throw new Error(`'${params.url}' answered ${response.statusCode}.`);
        }
        return await buffer(
            limitByteSize({
                chunks: response,
                maxSize: maxImageSize,
                tooLargeMessage: `'${params.url}' is too large.`,
            }),
        );
    } catch {
        /** One answer for every failure, so it can't be used to probe what a private address runs. */
        throw new RequestError({
            status: HttpStatus.BadGateway,
            message: `'${params.url}' could not be loaded.`,
        });
    }
}

/** Removes the least recently loaded images once the cache is over its size limit. */
async function pruneCache(cacheDir: string) {
    const files = (
        await Promise.all(
            (await readdir(cacheDir)).map(async (name) => {
                const path = join(cacheDir, name);
                /** Another request may have pruned it since it was listed. */
                const stats = await stat(path).catch(() => undefined);
                return (
                    stats && {
                        path,
                        size: stats.size,
                        modifiedAt: stats.mtimeMs,
                    }
                );
            }),
        )
    )
        .filter(check.isTruthy)
        .toSorted((first, second) => second.modifiedAt - first.modifiedAt);
    const {stalePaths} = files.reduce(
        (sum, file) => {
            const bytes = sum.bytes + file.size;
            return {
                bytes,
                stalePaths:
                    bytes > maxCacheSize.bytes
                        ? [
                              ...sum.stalePaths,
                              file.path,
                          ]
                        : sum.stalePaths,
            };
        },
        {
            bytes: 0,
            stalePaths: [] satisfies string[] as string[],
        },
    );
    await Promise.all(
        stalePaths.map(async (path) => {
            await rm(path, {
                force: true,
            });
        }),
    );
}

/**
 * The image at `rawUrl`, loaded by this server so that the browser never contacts the image's site,
 * and kept in `dataDir` for the next reader. Sends no cookies, refuses private and local addresses,
 * and refuses anything that is not an image by its own bytes, whatever its site calls it.
 */
export async function readRemoteImage({
    rawUrl,
    dataDir,
    agentOptions,
}: Readonly<
    {
        rawUrl: string;
        dataDir: string;
    } & PartialWithUndefined<{
        /** Loosens which addresses are refused. */
        agentOptions: RequestFilteringAgentOptions;
    }>
>) {
    const url = readHttpUrl(rawUrl);
    const cacheDir = join(dataDir, DataEntry.RemoteImages);
    const cachePath = join(cacheDir, createHash('sha256').update(url).digest('hex'));
    const cachedAt = (await stat(cachePath).catch(() => undefined))?.mtimeMs;
    const isCached = cachedAt != undefined && Date.now() - cachedAt < cacheAge.milliseconds;
    const contents = isCached
        ? await readFile(cachePath)
        : await downloadImage({
              url,
              agentOptions,
              signal: AbortSignal.timeout(
                  convertDuration(
                      {
                          seconds: 20,
                      },
                      {
                          milliseconds: true,
                      },
                  ).milliseconds,
              ),
          });
    const contentType = sniffImageContentType(contents);
    if (!contentType) {
        throw new RequestError({
            status: HttpStatus.UnsupportedMediaType,
            message: `'${url}' is not a supported image.`,
        });
    }
    if (!isCached) {
        await mkdir(cacheDir, {
            recursive: true,
        });
        await replaceFile({
            filePath: cachePath,
            contents,
        });
        await pruneCache(cacheDir);
    }
    return {
        contents,
        contentType,
    };
}
