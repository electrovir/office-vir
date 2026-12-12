import {assert, assertWrap} from '@augment-vir/assert';
import {HttpStatus} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RequestError} from './app-route.js';
import {ImageContentType} from './document-formats.js';
import {readRemoteImage} from './remote-images.js';

const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

/**
 * Runs `test` against a site on this computer that serves a PNG it calls HTML at `/image`, a
 * redirect to that PNG at `/moved`, and HTML it calls a PNG everywhere else.
 */
async function withImageSite(
    test: (site: Readonly<{origin: string; dataDir: string; requests: string[]}>) => Promise<void>,
) {
    const requests: string[] = [];
    const server = createServer((request, response) => {
        requests.push(request.url || '');
        if (request.url === '/moved') {
            response.writeHead(HttpStatus.Found, {
                location: '/image',
            });
            response.end();
        } else if (request.url === '/image') {
            response.writeHead(HttpStatus.Ok, {
                'content-type': 'text/html',
            });
            response.end(png);
        } else {
            response.writeHead(HttpStatus.Ok, {
                'content-type': 'image/png',
            });
            response.end('<html></html>');
        }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-remote-images-'));
    try {
        await test({
            origin: `http://127.0.0.1:${assertWrap.isNotString(assertWrap.isDefined(server.address())).port}`,
            dataDir,
            requests,
        });
    } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        await rm(dataDir, {
            recursive: true,
            force: true,
        });
    }
}

/** The status `readRemoteImage` refuses with, or `undefined` when it doesn't. */
async function readRefusal(params: Parameters<typeof readRemoteImage>[0]) {
    try {
        await readRemoteImage(params);
        return undefined;
    } catch (error) {
        assert.instanceOf(error, RequestError);
        return error.status;
    }
}

const allowLocal = {
    allowPrivateIPAddress: true,
};

describe(readRemoteImage.name, () => {
    it('refuses local addresses and anything that is not a web address', async () => {
        await withImageSite(async ({origin, dataDir, requests}) => {
            const statuses = [
                await readRefusal({
                    rawUrl: `${origin}/image`,
                    dataDir,
                }),
                await readRefusal({
                    rawUrl: 'file:///etc/passwd',
                    dataDir,
                }),
                await readRefusal({
                    rawUrl: 'not an address',
                    dataDir,
                }),
            ];

            assert.deepEquals(
                {
                    statuses,
                    requests,
                },
                {
                    statuses: [
                        HttpStatus.BadGateway,
                        HttpStatus.BadRequest,
                        HttpStatus.BadRequest,
                    ],
                    requests: [],
                },
            );
        });
    });
    it('follows redirects, names the image by its bytes, and loads it only once', async () => {
        await withImageSite(async ({origin, dataDir, requests}) => {
            const params = {
                rawUrl: `${origin}/moved`,
                dataDir,
                agentOptions: allowLocal,
            };
            const first = await readRemoteImage(params);
            const second = await readRemoteImage(params);

            assert.deepEquals(
                {
                    contentType: first.contentType,
                    isSame: first.contents.equals(png) && second.contents.equals(png),
                    requests,
                },
                {
                    contentType: ImageContentType.Png,
                    isSame: true,
                    requests: [
                        '/moved',
                        '/image',
                    ],
                },
            );
        });
    });
    it('refuses what is not an image, whatever its site calls it', async () => {
        await withImageSite(async ({origin, dataDir}) => {
            assert.strictEquals(
                await readRefusal({
                    rawUrl: `${origin}/page`,
                    dataDir,
                    agentOptions: allowLocal,
                }),
                HttpStatus.UnsupportedMediaType,
            );
        });
    });
});
