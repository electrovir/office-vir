// cspell:word sdkjs
import {assert, assertWrap} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {once} from 'node:events';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildUrl} from 'url-vir';
import {serveEditorAsset} from './editor-assets.js';

describe(serveEditorAsset.name, () => {
    it('compresses spreadsheet scripts only when accepted and leaves other requests to DocService', async () => {
        const vendorDir = await mkdtemp(join(tmpdir(), 'office-vir-assets-'));
        const script = '/sdkjs/cell/sdk-all.js';
        await mkdir(join(vendorDir, 'sdkjs', 'cell'), {
            recursive: true,
        });
        await writeFile(join(vendorDir, script), 'const sample = 1;');
        const server = createServer(async (request, response) => {
            if (
                !(await serveEditorAsset(
                    {
                        request,
                        response,
                        url: new URL(request.url || '', 'http://localhost'),
                    },
                    vendorDir,
                ))
            ) {
                response.end('forwarded');
            }
        }).listen(0);
        try {
            await once(server, 'listening');
            const {port} = assertWrap.isObject(server.address());
            const results = await Promise.all(
                [
                    {
                        pathname: script,
                        encoding: 'gzip, br',
                    },
                    {
                        pathname: script,
                        encoding: 'gzip;q=0',
                    },
                    {
                        pathname: '/sdkjs/word/sdk-all.js',
                        encoding: 'gzip',
                    },
                    {
                        pathname: '/sdkjs/common/AllFonts.js',
                        encoding: 'gzip',
                    },
                ].map(async ({pathname, encoding}) => {
                    const response = await fetch(
                        buildUrl('http://localhost', {
                            port,
                            pathname,
                        }).href,
                        {
                            headers: {
                                'accept-encoding': encoding,
                            },
                        },
                    );
                    return {
                        compressed: response.headers.get('content-encoding') === 'gzip',
                        body: await response.text(),
                    };
                }),
            );
            const forwarded = {
                compressed: false,
                body: 'forwarded',
            };
            assert.deepEquals(results, [
                {
                    compressed: true,
                    body: 'const sample = 1;',
                },
                forwarded,
                forwarded,
                forwarded,
            ]);
        } finally {
            server.close();
            await rm(vendorDir, {
                recursive: true,
                force: true,
            });
        }
    });
});
