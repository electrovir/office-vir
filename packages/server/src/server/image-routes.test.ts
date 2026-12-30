// cspell:word nosniff
import {assert} from '@augment-vir/assert';
import {HttpMethod, HttpStatus} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {jwtVerify} from 'jose';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {type imageInsertShape} from '../library-api.js';
import {AppRoute} from './app-route.js';
import {DocServiceSecret, ensureSecrets} from './secrets.js';
import {buildRouteUrl, ensureFileId, logInAlice, withTestServer} from './test-server.mock.js';

const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';

describe('imageRoutes', () => {
    it('serves an image as nothing but an image that runs no script', async () => {
        await withTestServer(async (testServer) => {
            await mkdir(join(testServer.documentsDir, 'pics'));
            await writeFile(join(testServer.documentsDir, 'pics', 'logo.SVG'), svg);
            const headers = await logInAlice(testServer);

            const response = await fetch(
                buildRouteUrl({
                    testServer,
                    route: AppRoute.Image,
                    search: {
                        name: 'pics/logo.SVG',
                    },
                }),
                {
                    headers,
                },
            );

            assert.deepEquals(
                {
                    status: response.status,
                    contentType: response.headers.get('content-type'),
                    sniffing: response.headers.get('x-content-type-options'),
                    policy: response.headers.get('content-security-policy'),
                    body: await response.text(),
                },
                {
                    status: HttpStatus.Ok,
                    contentType: 'image/svg+xml',
                    sniffing: 'nosniff',
                    policy: "sandbox; default-src 'none'; style-src 'unsafe-inline'",
                    body: svg,
                },
            );
        });
    });
    it('serves only images, only to a logged in user', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'doc.docx'), 'contents');
            await writeFile(join(testServer.documentsDir, 'logo.svg'), svg);
            await mkdir(join(testServer.documentsDir, 'folder.png'));
            const headers = await logInAlice(testServer);
            async function readStatus(route: AppRoute, search: Readonly<Record<string, string>>) {
                return (
                    await fetch(
                        buildRouteUrl({
                            testServer,
                            route,
                            search,
                        }),
                        {
                            headers,
                            redirect: 'manual',
                        },
                    )
                ).status;
            }

            const loggedOut = await fetch(
                buildRouteUrl({
                    testServer,
                    route: AppRoute.Image,
                    search: {
                        name: 'logo.svg',
                    },
                }),
                {
                    redirect: 'manual',
                },
            );

            assert.deepEquals(
                [
                    await readStatus(AppRoute.Image, {
                        name: 'doc.docx',
                    }),
                    await readStatus(AppRoute.Image, {
                        name: '../logo.svg',
                    }),
                    await readStatus(AppRoute.Image, {
                        name: 'missing.png',
                    }),
                    await readStatus(AppRoute.Image, {
                        name: 'folder.png',
                    }),
                    await readStatus(AppRoute.RemoteImage, {
                        url: `${testServer.origin}${AppRoute.Library}`,
                    }),
                    await readStatus(AppRoute.RemoteImage, {
                        url: 'file:///etc/passwd',
                    }),
                    loggedOut.status,
                ],
                [
                    HttpStatus.BadRequest,
                    HttpStatus.BadRequest,
                    HttpStatus.NotFound,
                    HttpStatus.NotFound,
                    HttpStatus.BadGateway,
                    HttpStatus.BadRequest,
                    HttpStatus.Unauthorized,
                ],
            );
        });
    });
    it('signs an image address that DocService can then load the image from', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'photo.PNG'), 'pixels');
            await writeFile(join(testServer.documentsDir, 'doc.docx'), 'contents');
            const headers = await logInAlice(testServer);
            async function requestInsert(name: string) {
                return await fetch(
                    buildRouteUrl({
                        testServer,
                        route: AppRoute.ImageInsert,
                    }),
                    {
                        method: HttpMethod.Post,
                        headers: {
                            ...headers,
                            origin: testServer.origin,
                        },
                        body: JSON.stringify({
                            name,
                            command: 'add',
                        }),
                    },
                );
            }

            const insert: typeof imageInsertShape.runtimeType = await (
                await requestInsert('photo.PNG')
            ).json();
            const {token, ...unsigned} = insert;
            const imageUrl = buildRouteUrl({
                testServer,
                route: AppRoute.File,
                search: {
                    name: 'photo.PNG',
                },
            });
            const {payload} = await jwtVerify(
                token,
                new TextEncoder().encode(
                    (await ensureSecrets(testServer.dataDir)).docService[DocServiceSecret.Inbox],
                ),
            );
            const loaded = await fetch(imageUrl, {
                headers: {
                    authorization: `Bearer ${await testServer.signDocServiceToken({
                        url: imageUrl,
                    })}`,
                },
            });

            assert.deepEquals(
                {
                    unsigned,
                    signed: {
                        c: payload.c,
                        images: payload.images,
                    },
                    loaded: await loaded.text(),
                    missing: (await requestInsert('missing.png')).status,
                    document: (await requestInsert('doc.docx')).status,
                },
                {
                    unsigned: {
                        c: 'add',
                        images: [
                            {
                                fileType: 'png',
                                url: imageUrl,
                            },
                        ],
                    },
                    signed: unsigned,
                    loaded: 'pixels',
                    missing: HttpStatus.NotFound,
                    document: HttpStatus.BadRequest,
                },
            );
        });
    });
    it('draws no thumbnail of a markdown document', async () => {
        await withTestServer(async (testServer) => {
            await writeFile(join(testServer.documentsDir, 'notes.md'), '# Notes\n');
            await ensureFileId({
                testServer,
                name: 'notes.md',
            });

            const response = await fetch(
                buildRouteUrl({
                    testServer,
                    route: AppRoute.Thumbnail,
                    search: {
                        name: 'notes.md',
                    },
                }),
                {
                    headers: await logInAlice(testServer),
                },
            );

            assert.strictEquals(response.status, HttpStatus.NotFound);
        });
    });
});
