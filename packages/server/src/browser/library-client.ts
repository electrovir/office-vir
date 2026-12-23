import {extractExtension, HttpMethod, HttpStatus} from '@augment-vir/common';
import {assertWrapValidShape} from 'object-shape-tester';
import {buildUrl, UrlEncoding} from 'url-vir';
import {libraryShape} from '../library-api.js';
import {type postRequestShapes} from '../post-request-shapes.js';
import {AppRoute} from '../server/app-route.js';
import {updateStatusAnswerShape} from '../updates-api.js';
import {usersListShape} from '../users-api.js';

/** The path of `name` inside `folder`, where `''` is the documents folder itself. */
export function joinPath({folder, name}: Readonly<{folder: string; name: string}>) {
    return folder ? `${folder}/${name}` : name;
}

export function findParentFolder(path: string) {
    return path.split('/').slice(0, -1).join('/');
}

/** How the pages show `folder`, where `''` is the documents folder itself. */
export function formatFolderLabel(folder: string) {
    return folder ? `Documents/${folder}` : 'Documents';
}

export function findBaseName(path: string) {
    return path.split('/').at(-1) || path;
}

export function buildRoute(route: AppRoute, search?: Readonly<Record<string, string>> | undefined) {
    return buildUrl(
        globalThis.location.origin,
        {
            pathname: route,
            search,
        },
        {
            encoding: UrlEncoding.Encode,
        },
    ).href;
}

/** Throws the server's own message when it refused the request `response` answers. */
async function assertOk(response: Readonly<Response>) {
    if (!response.ok) {
        throw new Error((await response.text()) || `The request failed with ${response.status}.`);
    }
}

/** Sends `request`, throwing the server's own message when it refuses. */
export async function sendRequest(url: string, request: Readonly<RequestInit>) {
    const response = await fetch(url, request);
    await assertOk(response);
    return response;
}

/** The body each route {@link postJson} sends to takes. */
type PostBodies = {
    [Route in keyof typeof postRequestShapes]: (typeof postRequestShapes)[Route]['runtimeType'];
};

export async function postJson<const Route extends keyof PostBodies>(
    route: Route,
    body: Readonly<PostBodies[Route]>,
) {
    return await sendRequest(buildRoute(route), {
        method: HttpMethod.Post,
        headers: {
            'content-type': 'application/json',
        },
        body: JSON.stringify(body),
    });
}

export async function fetchLibrary() {
    return assertWrapValidShape(
        await (await sendRequest(buildRoute(AppRoute.Library), {})).json(),
        libraryShape,
    );
}

export async function fetchUsers() {
    return assertWrapValidShape(
        await (await sendRequest(buildRoute(AppRoute.Users), {})).json(),
        usersListShape,
    );
}

export async function fetchUpdateStatus() {
    return assertWrapValidShape(
        await (await sendRequest(buildRoute(AppRoute.UpdateStatus), {})).json(),
        updateStatusAnswerShape,
    );
}

async function postFile({file, name}: Readonly<{file: File; name: string}>) {
    return await fetch(
        buildRoute(AppRoute.Upload, {
            name,
        }),
        {
            method: HttpMethod.Post,
            body: file,
        },
    );
}

/** Uploads `file` to the path `name` inside the documents folder. */
export async function uploadFile(params: Readonly<{file: File; name: string}>) {
    await assertOk(await postFile(params));
}

/**
 * Uploads the image `file` into `folder` and gives the path it got. Unlike {@link uploadFile}, a
 * name that is taken is not an error: the image is stored under a new name instead, since every
 * pasted image arrives with the same name.
 */
export async function uploadImage({file, folder}: Readonly<{file: File; folder: string}>) {
    const {basename, extension} = extractExtension(file.name);
    const name = joinPath({
        folder,
        name: file.name,
    });
    const first = await postFile({
        file,
        name,
    });
    if (first.status !== HttpStatus.Conflict) {
        await assertOk(first);
        return name;
    }
    const retryName = joinPath({
        folder,
        name: `${basename}-${Date.now()}${extension}`,
    });
    await assertOk(
        await postFile({
            file,
            name: retryName,
        }),
    );
    return retryName;
}
