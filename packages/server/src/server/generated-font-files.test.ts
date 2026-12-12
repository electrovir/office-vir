import {assert, assertWrap} from '@augment-vir/assert';
import {createArray, createUuidV4, HttpMethod, HttpStatus} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {once} from 'node:events';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildUrl} from 'url-vir';
import {scrambleFontStart, serveGeneratedFontFile, toWebAllFonts} from './generated-font-files.js';
import {buildFontSetPaths, buildRuntimeConfigPath} from './generated-fonts.js';

describe(toWebAllFonts.name, () => {
    it('names each font file by its set and index and keeps the rest', () => {
        assert.strictEquals(
            toWebAllFonts({
                allFontsJs: [
                    'window["__all_fonts_js_version__"] = 2;',
                    '',
                    'window["__fonts_files"] = [',
                    '"/fonts/Say "hi".ttf",',
                    '"/fonts/b.otf"',
                    '];',
                    '',
                    'window["__fonts_infos"] = [];',
                ].join('\n'),
                setName: 'fonts-set',
            }),
            [
                'window["__all_fonts_js_version__"] = 2;',
                '',
                'window["__fonts_files"] = [',
                '"fonts-set_0",',
                '"fonts-set_1"',
                '];',
                '',
                'window["__fonts_infos"] = [];',
            ].join('\n'),
        );
    });
    it('refuses a file with no font file list', () => {
        assert.throws(() => {
            return toWebAllFonts({
                allFontsJs: 'window["__fonts_infos"] = [];',
                setName: 'fonts-set',
            });
        });
    });
});

describe(serveGeneratedFontFile.name, () => {
    it('serves a font listed by its set with only its start scrambled, and nothing unlisted', async () => {
        const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-font-files-'));
        const fontPath = join(dataDir, 'font.ttf');
        const font = Uint8Array.from(createArray(64, (index) => index));
        await writeFile(fontPath, font);
        const fontSetName = `fonts-${createUuidV4()}`;
        const fontSetDir = join(dataDir, fontSetName);
        const fontSet = buildFontSetPaths(fontSetDir);
        await mkdir(fontSetDir, {
            recursive: true,
        });
        await writeFile(fontSet.x2tAllFontsPath, `window["__fonts_files"] = [\n"${fontPath}"\n];`);
        await writeFile(
            buildRuntimeConfigPath(dataDir),
            JSON.stringify({
                FileConverter: {
                    converter: {
                        fontDir: fontSetDir,
                    },
                },
            }),
        );
        const server = createServer(async (request, response) => {
            const isServed = await serveGeneratedFontFile({
                request,
                response,
                url: new URL(request.url || '', 'http://localhost'),
                dataDir,
            });
            if (!isServed) {
                response.writeHead(HttpStatus.MethodNotAllowed).end();
            }
        }).listen(0);
        try {
            await once(server, 'listening');
            const {port} = assertWrap.isObject(server.address());
            async function request(method: HttpMethod, path: string) {
                const response = await fetch(
                    buildUrl('http://localhost', {
                        port,
                        pathname: path,
                    }).href,
                    {
                        method,
                    },
                );
                return {
                    status: response.status,
                    bytes: new Uint8Array(await response.arrayBuffer()),
                };
            }
            const served = await request(HttpMethod.Get, `/fonts/${fontSetName}_0`);
            const scrambledStart = served.bytes.subarray(0, 32);

            assert.deepEquals(
                {
                    status: served.status,
                    isStartChanged: !scrambledStart.every((byte, index) => byte === font[index]),
                    start: [...scrambleFontStart(scrambledStart)],
                    rest: [...served.bytes.subarray(32)],
                    statuses: await Promise.all(
                        [
                            request(HttpMethod.Head, `/fonts/${fontSetName}_0`),
                            request(HttpMethod.Get, `/fonts/${fontSetName}_1`),
                            request(HttpMethod.Get, `/fonts/fonts-${createUuidV4()}_0`),
                            request(HttpMethod.Get, '/fonts/0'),
                            request(HttpMethod.Post, `/fonts/${fontSetName}_0`),
                        ].map(async (response) => {
                            const {status, bytes} = await response;
                            return [
                                status,
                                bytes.length,
                            ];
                        }),
                    ),
                },
                {
                    status: HttpStatus.Ok,
                    isStartChanged: true,
                    start: [...font.subarray(0, 32)],
                    rest: [...font.subarray(32)],
                    statuses: [
                        [
                            HttpStatus.Ok,
                            0,
                        ],
                        [
                            HttpStatus.NotFound,
                            0,
                        ],
                        [
                            HttpStatus.NotFound,
                            0,
                        ],
                        [
                            HttpStatus.NotFound,
                            0,
                        ],
                        [
                            HttpStatus.MethodNotAllowed,
                            0,
                        ],
                    ],
                },
            );
        } finally {
            server.close();
            await rm(dataDir, {
                recursive: true,
                force: true,
            });
        }
    });
});
