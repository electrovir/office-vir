import {HttpStatus, type SelectFrom} from '@augment-vir/common';
import {readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {findPathSpelling} from '../util/path-key.js';
import {RequestError, type RouteContext} from './app-route.js';
import {
    findDocumentFormat,
    findImageContentType,
    findSafePath,
    isStoredFile,
} from './document-formats.js';

type RequestedPathParams = Readonly<
    SelectFrom<RouteContext, {documentsDir: true}> & {rawPath: string}
>;

type RequestedUrlParams = Readonly<SelectFrom<RouteContext, {documentsDir: true; url: true}>>;

/**
 * `segments` spelled the way they are on disk inside `folder`. The ones that aren't on disk yet are
 * left as they are, without reading the disk for each, since a request can name any number of
 * them.
 */
async function findStoredSegments({folder, segments: [
        segment,
        ...rest
    ]}: Readonly<{folder: string; segments: ReadonlyArray<string>}>): Promise<string[]> {
    if (!segment) {
        return [];
    }
    const stored = findPathSpelling({
        path: segment,
        paths: await readdir(folder).catch((): string[] => []),
    });
    return stored
        ? [
              stored,
              ...(await findStoredSegments({
                  folder: join(folder, stored),
                  segments: rest,
              })),
          ]
        : [
              segment,
              ...rest,
          ];
}

/**
 * `rawPath` as a {@link findSafePath safe path} spelled the way it is on disk, or `undefined` when
 * it isn't safe. Every path a request names must go through here before it is used, so that any
 * letter case of it reaches the one file, with its one record and editing session.
 */
async function findRequestedPath({documentsDir, rawPath}: RequestedPathParams) {
    const path = findSafePath(rawPath);
    return (
        path &&
        (
            await findStoredSegments({
                folder: documentsDir,
                segments: path.split('/'),
            })
        ).join('/')
    );
}

/** Same as {@link findRequestedPath} but throws a 400 for a path that isn't safe. */
export async function readRequestedPath(params: RequestedPathParams) {
    const path = await findRequestedPath(params);
    if (!path) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: `'${params.rawPath}' is not a valid name.`,
        });
    }
    return path;
}

/**
 * The supported document that `rawPath` names in any letter case, with its format. `undefined` when
 * it is not a {@link findSafePath safe path} or not a supported document.
 */
async function findDocument(params: RequestedPathParams) {
    const name = await findRequestedPath(params);
    const format = name && findDocumentFormat(name);
    return name && format
        ? {
              name,
              format,
          }
        : undefined;
}

/** Same as {@link findDocument} but throws a 400 for a name that is not a supported document. */
export async function readDocument(params: RequestedPathParams) {
    const document = await findDocument(params);
    if (!document) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: `'${params.rawPath}' is not a supported document.`,
        });
    }
    return document;
}

function readNameParam({documentsDir, url}: RequestedUrlParams) {
    return {
        documentsDir,
        rawPath: url.searchParams.get('name') || '',
    };
}

/** {@link findDocument} for the `name` query parameter of `url`. */
export async function findDocumentFromUrl(params: RequestedUrlParams) {
    return await findDocument(readNameParam(params));
}

/** {@link readDocument} for the `name` query parameter of `url`. */
export async function readDocumentFromUrl(params: RequestedUrlParams) {
    return await readDocument(readNameParam(params));
}

/**
 * The image that `rawPath` names in any letter case, with its content type, or a 400 when it is not
 * a {@link findSafePath safe path} or not an image.
 */
export async function readImage(params: RequestedPathParams) {
    const name = await findRequestedPath(params);
    const contentType = name && findImageContentType(name);
    if (!name || !contentType) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: `'${params.rawPath}' is not a supported image.`,
        });
    }
    return {
        name,
        contentType,
    };
}

/**
 * The path of the file this server stores, a supported document or an image, that the `name` query
 * parameter of `url` names in any letter case, or a 400.
 */
export async function readStoredFileName(params: RequestedUrlParams) {
    const requested = readNameParam(params);
    const name = await findRequestedPath(requested);
    if (!name || !isStoredFile(name)) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: `'${requested.rawPath}' is not a supported document or image.`,
        });
    }
    return name;
}
