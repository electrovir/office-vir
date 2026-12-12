// cspell:words fontengine
import {HttpMethod, HttpStatus, type SelectFrom} from '@augment-vir/common';
import {createReadStream} from 'node:fs';
import {open, readFile, stat} from 'node:fs/promises';
import {basename, join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';
import type {RouteContext} from './app-route.js';
import {acceptsGzip} from './editor-assets.js';
import {buildFontSetPaths, findLiveFontSetDir, isFontSetName} from './generated-fonts.js';

/**
 * The key that Euro-Office XORs over the start of every font it gives the editors, and that the
 * editors XOR back off (`SaveWebFonts` in `DesktopEditor/fontengine/ApplicationFontsWorker.cpp` of
 * `Euro-Office/core`).
 */
const webFontKey = [
    0xa0,
    0x66,
    0xd6,
    0x20,
    0x14,
    0x96,
    0x47,
    0xfa,
    0x95,
    0x69,
    0xb8,
    0x50,
    0xb0,
    0x41,
    0x49,
    0x48,
];
/**
 * How many leading bytes of each font the editors un-XOR (`count_decode=Math.min(32,stream.size)`
 * in sdkjs's `sdk-all.js`).
 */
const scrambledByteCount = 32;

const fontFilesStart = 'window["__fonts_files"] = [\n';
const fontFilesEnd = '\n];';

/** Splits x2t's `AllFonts.js` around its list of font file paths, which it writes one per line. */
function splitAllFonts(allFontsJs: string) {
    const listStart = allFontsJs.indexOf(fontFilesStart) + fontFilesStart.length;
    const listEnd = allFontsJs.indexOf(fontFilesEnd, listStart);
    if (listStart < fontFilesStart.length || listEnd < 0) {
        throw new Error("x2t's AllFonts.js has no font file list.");
    }
    return {
        before: allFontsJs.slice(0, listStart),
        /** X2t writes the paths without escaping them, so they can't be parsed as JSON. */
        fontFiles: allFontsJs
            .slice(listStart, listEnd)
            .split('\n')
            .map((line) => line.replace(/^"/, '').replace(/",?$/, '')),
        after: allFontsJs.slice(listEnd),
    };
}

/**
 * The editors' `AllFonts.js`: x2t's, with each font file named by `setName`, the set that
 * `allFontsJs` belongs to, and its index in that set. That name is the URL the editors fetch the
 * font from under `/fonts/`.
 */
export function toWebAllFonts({
    allFontsJs,
    setName,
}: Readonly<{allFontsJs: string; setName: string}>) {
    const {before, fontFiles, after} = splitAllFonts(allFontsJs);
    return [
        before,
        [...fontFiles.keys()]
            .map((index) => {
                return `"${setName}_${index}"`;
            })
            .join(',\n'),
        after,
    ].join('');
}

/** XORs Euro-Office's web font key over `bytes`, the start of a font file. */
export function scrambleFontStart(bytes: Readonly<Uint8Array>) {
    return Uint8Array.from(bytes, (byte, index) => {
        return byte ^ (webFontKey[index % webFontKey.length] ?? 0);
    });
}

/** The part of `pathname` after `prefix`, when it is one path segment. */
function extractLeaf({pathname, prefix}: Readonly<{pathname: string; prefix: string}>) {
    const leaf = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : '';
    return leaf && !leaf.includes('/') ? leaf : undefined;
}

type ServeParams = Readonly<
    SelectFrom<
        RouteContext,
        {
            request: true;
            response: true;
        }
    >
>;

/** Sends a file, XORing the web font key over its start when it is a font for the editors. */
async function sendFile({
    request,
    response,
    filePath,
    contentType,
    isWebFont,
}: ServeParams &
    Readonly<{
        filePath: string;
        contentType: string;
        isWebFont: boolean;
    }>) {
    const stats = await stat(filePath).catch(() => undefined);
    if (!stats?.isFile()) {
        response.writeHead(HttpStatus.NotFound).end();
        return;
    }
    const compress =
        isWebFont &&
        acceptsGzip({
            request,
            response,
        });
    response.writeHead(HttpStatus.Ok, {
        'content-type': contentType,
        ...(compress
            ? {
                  'content-encoding': 'gzip',
              }
            : {
                  'content-length': stats.size,
              }),
        /** The files change in place when fonts are added, and their URLs don't. */
        'cache-control': 'no-cache',
    });
    if (request.method === HttpMethod.Head) {
        response.end();
        return;
    }
    const start = isWebFont ? await readFileStart(filePath) : new Uint8Array();
    const gzip = compress ? createGzip() : undefined;
    if (start.length) {
        (gzip || response).write(scrambleFontStart(start));
    }
    const source = createReadStream(filePath, {
        start: start.length,
    });
    if (gzip) {
        await pipeline(source, gzip, response);
    } else {
        await pipeline(source, response);
    }
}

async function readFileStart(filePath: string) {
    const handle = await open(filePath);
    try {
        const {buffer, bytesRead} = await handle.read({
            buffer: new Uint8Array(scrambledByteCount),
            position: 0,
        });
        return buffer.subarray(0, bytesRead);
    } finally {
        await handle.close();
    }
}

/**
 * Responds to the editors' requests for the generated fonts: their `AllFonts.js`, the font picker's
 * thumbnails, and each font file, which is served from the folder it was found in. Returns whether
 * it responded.
 */
export async function serveGeneratedFontFile({
    request,
    response,
    url,
    dataDir,
}: ServeParams & Readonly<SelectFrom<RouteContext, {url: true; dataDir: true}>>) {
    if (request.method !== HttpMethod.Get && request.method !== HttpMethod.Head) {
        return false;
    }
    const liveFontSetDir = await findLiveFontSetDir(dataDir);
    if (!liveFontSetDir) {
        return false;
    }
    const paths = buildFontSetPaths(liveFontSetDir);
    const thumbnail = extractLeaf({
        pathname: url.pathname,
        prefix: '/sdkjs/common/Images/',
    });
    const webFontName = extractLeaf({
        pathname: url.pathname,
        prefix: '/fonts/',
    });
    if (url.pathname === '/sdkjs/common/AllFonts.js') {
        const allFontsJs = toWebAllFonts({
            allFontsJs: await readFile(paths.x2tAllFontsPath, 'utf8'),
            setName: basename(liveFontSetDir),
        });
        response.writeHead(HttpStatus.Ok, {
            'content-type': 'text/javascript',
            'cache-control': 'no-cache',
        });
        response.end(request.method === HttpMethod.Head ? undefined : allFontsJs);
    } else if (thumbnail?.startsWith('fonts_thumbnail')) {
        await sendFile({
            request,
            response,
            filePath: join(paths.thumbnailsDir, thumbnail),
            contentType: 'image/png',
            isWebFont: false,
        });
    } else if (webFontName) {
        const webFont = /^(?<setName>[^_]+)_(?<index>\d+)$/.exec(webFontName)?.groups;
        /**
         * An editor keeps asking for fonts by the set its `AllFonts.js` came from, which lists them
         * in a different order than the live set once a font is added.
         */
        const allFontsJs =
            webFont?.setName && isFontSetName(webFont.setName)
                ? await readFile(
                      buildFontSetPaths(join(dataDir, webFont.setName)).x2tAllFontsPath,
                      'utf8',
                  ).catch(() => undefined)
                : undefined;
        const fontFile = allFontsJs && splitAllFonts(allFontsJs).fontFiles[Number(webFont?.index)];
        if (fontFile) {
            await sendFile({
                request,
                response,
                filePath: fontFile,
                contentType: 'application/octet-stream',
                isWebFont: true,
            });
        } else {
            response.writeHead(HttpStatus.NotFound).end();
        }
    } else {
        return false;
    }
    return true;
}
