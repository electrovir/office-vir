import {assertWrap} from '@augment-vir/assert';
import {
    arrayToObject,
    getEnumValues,
    HttpStatus,
    type PartialWithUndefined,
} from '@augment-vir/common';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {BrowserScript, buildBrowserBundleName, buildBrowserScriptEntryPath} from '../file-paths.js';
import {AppRoute, RouteAccess, type RouteDefinition} from './app-route.js';

const bundleCache: PartialWithUndefined<Record<BrowserScript, Promise<string>>> = {};

/**
 * Bundles `script` from its entry file. `esbuild` is only imported here, so a release, which
 * doesn't ship it, never loads it.
 */
export async function bundleBrowserScript(script: BrowserScript) {
    const {build} = await import('esbuild');
    const {outputFiles} = await build({
        entryPoints: [
            buildBrowserScriptEntryPath(script),
        ],
        bundle: true,
        format: 'esm',
        platform: 'browser',
        minify: true,
        /**
         * `@augment-vir/common` and `object-shape-tester` import Node built-ins dynamically, only
         * when they run in Node.
         */
        external: [
            'node:*',
        ],
        write: false,
        logLevel: 'silent',
    });
    return assertWrap.isDefined(outputFiles[0]).text;
}

/**
 * The bundle of `script`, read from beside this script in a release and bundled on first use
 * otherwise, then kept in memory.
 */
async function readBrowserBundle(script: BrowserScript) {
    bundleCache[script] =
        bundleCache[script] ||
        (globalThis.isOfficeVirRelease
            ? readFile(join(import.meta.dirname, buildBrowserBundleName(script)), 'utf8')
            : bundleBrowserScript(script));
    try {
        return await bundleCache[script];
    } catch (error) {
        /** A failed bundle is built again by the next request. */
        bundleCache[script] = undefined;
        throw error;
    }
}

const browserScriptPaths = {
    [BrowserScript.MarkdownEditor]: AppRoute.MarkdownScript,
    [BrowserScript.EuroOfficeEditor]: AppRoute.EuroOfficeScript,
    [BrowserScript.Home]: AppRoute.HomeScript,
    [BrowserScript.Settings]: AppRoute.SettingsScript,
} as const satisfies Record<BrowserScript, AppRoute>;

/** Serves every {@link BrowserScript}'s bundle to the pages that load it. */
export const browserScriptRoutes = arrayToObject(getEnumValues(BrowserScript), (script) => {
    return {
        key: browserScriptPaths[script],
        value: {
            access: RouteAccess.Session,
            async handle({response}) {
                const bundle = await readBrowserBundle(script);
                response.writeHead(HttpStatus.Ok, {
                    'content-type': 'text/javascript; charset=utf-8',
                });
                response.end(bundle);
            },
        } satisfies RouteDefinition,
    };
    /** `arrayToObject` can't know that every script was given, which makes every key optional. */
}) satisfies Partial<Record<AppRoute, RouteDefinition>> as Record<
    (typeof browserScriptPaths)[BrowserScript],
    RouteDefinition
>;
