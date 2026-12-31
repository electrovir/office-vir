// cspell:word licence
/**
 * Packs the release assets that `npx office-vir` installs into `dist-release/`, one gzipped tarball
 * per {@link ReleaseFolder}. Builds the folders every platform shares, or with `--platform-specific`
 * this platform's own. Run `npm run fetch-vendor` for the downloaded folders first.
 *
 * Usage: build-release [--platform-specific]
 */

import {assertWrap, check} from '@augment-vir/assert';
import {
    getEnumValues,
    getObjectTypedEntries,
    getObjectTypedKeys,
    log,
    type MaybePromise,
} from '@augment-vir/common';
import {findAncestor, readPackageJson} from '@augment-vir/node';
import {FlagRequirement, parseArgs} from 'cli-vir';
import {build} from 'esbuild';
import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import {cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, parse} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {
    getReleaseAssetName,
    isReleaseFolderPlatformSpecific,
    readCurrentReleasePlatform,
    ReleaseFolder,
} from 'office-vir';
import {
    appScriptSourcePaths,
    BrowserScript,
    buildBrowserBundleName,
    buildIconFilePath,
    buildLegalFilePath,
    documentTemplatesDir,
    IconFile,
    LegalFile,
    packageDir,
    releaseAssetsDir,
    vendorRootDir,
} from './file-paths.js';
import {bundleBrowserScript} from './server/browser-bundles.js';
import {euroOfficeVersion, type VendorDir} from './vendor-layout.js';

/** PGlite loads its WebAssembly from beside its own files, so it ships unbundled. */
const pgliteName = '@electric-sql/pglite';

/**
 * The package folders of everything the package in `dir` depends on outside of development, at any
 * depth, found the way Node resolves them. Recursion leaves TypeScript no return type to infer.
 */
async function findDependencyDirs(
    dir: string,
    foundDirs: ReadonlyArray<string> = [],
): Promise<string[]> {
    const {dependencies = {}} = await readPackageJson(dir);
    return await getObjectTypedKeys(dependencies).reduce(
        async (previousDirs, name) => {
            const dirs = await previousDirs;
            const dependencyDir = findAncestor(dir, (path) => {
                return existsSync(join(path, 'node_modules', name, 'package.json'));
            });
            const foundDir = dependencyDir && join(dependencyDir, 'node_modules', name);
            return !foundDir || dirs.includes(foundDir)
                ? dirs
                : await findDependencyDirs(foundDir, [
                      ...dirs,
                      foundDir,
                  ]);
        },
        Promise.resolve([...foundDirs]),
    );
}

/**
 * The license files of every npm package the app depends on at any depth, each under its package's
 * name. That covers everything the app bundles, and some packages it does not.
 */
async function readThirdPartyLicenses() {
    const sections = await Promise.all(
        (await findDependencyDirs(packageDir)).toSorted().map(async (dir) => {
            const licenses = await Promise.all(
                (await readdir(dir))
                    .filter((name) => /^(?:license|licence|copying|notice)/i.test(name))
                    .map((name) => readFile(join(dir, name), 'utf8')),
            );
            const packageJson = await readPackageJson(dir);
            return [
                `${packageJson.name} ${packageJson.version} (${packageJson.license || 'no license field'})`,
                ...(licenses.length ? licenses : ['This package contains no license file.']),
            ].join('\n\n');
        }),
    );
    return sections.join(`\n\n${'-'.repeat(80)}\n\n`);
}

/** Bundles the app scripts into `dir`, beside the browser scripts and PGlite. */
async function buildApp(dir: string) {
    await build({
        entryPoints: getObjectTypedEntries(appScriptSourcePaths).map(
            ([
                appScript,
                sourcePath,
            ]) => {
                return {
                    in: sourcePath,
                    out: parse(appScript).name,
                };
            },
        ),
        outdir: dir,
        bundle: true,
        format: 'esm',
        platform: 'node',
        target: 'node24',
        external: [
            'esbuild',
            pgliteName,
        ],
        /**
         * With `forge-adapter`'s `"sideEffects": false` honored, esbuild drops the call that
         * initializes its lazily wrapped modules, so `ForgeType` is undefined when the launcher
         * loads.
         */
        ignoreAnnotations: true,
        define: {
            'globalThis.isOfficeVirRelease': 'true',
        },
        /** Bundled CommonJS dependencies still call `require`, which ESM doesn't define. */
        banner: {
            js: "import {createRequire as createRequireForBundle} from 'node:module'; const require = createRequireForBundle(import.meta.url);",
        },
        logLevel: 'warning',
    });
    await Promise.all(
        getEnumValues(BrowserScript).map(async (script) => {
            await writeFile(
                join(dir, buildBrowserBundleName(script)),
                await bundleBrowserScript(script),
            );
        }),
    );
    await Promise.all(
        getEnumValues(IconFile).map(async (iconFile) => {
            await cp(buildIconFilePath(iconFile), join(dir, iconFile));
        }),
    );
    await writeFile(join(dir, 'THIRD-PARTY-LICENSES.txt'), await readThirdPartyLicenses());
    await cp(
        assertWrap.isDefined(
            findAncestor(fileURLToPath(import.meta.resolve(pgliteName)), (path) => {
                return existsSync(join(path, 'package.json'));
            }),
        ),
        join(dir, 'node_modules', pgliteName),
        {
            recursive: true,
            dereference: true,
        },
    );
}

/**
 * The folder each of these release folders' assets is packed from, built inside `workDir` when
 * needed. Every other release folder is packed from the vendor folder of the same name.
 */
const builtReleaseFolderSources = {
    [ReleaseFolder.DocumentTemplates]() {
        return documentTemplatesDir;
    },
    async [ReleaseFolder.App](workDir) {
        const dir = join(workDir, ReleaseFolder.App);
        await buildApp(dir);
        return dir;
    },
} satisfies Partial<Record<ReleaseFolder, (workDir: string) => MaybePromise<string>>>;

try {
    const args = parseArgs(
        process.argv,
        {
            platformSpecific: {
                flag: {
                    valueRequirement: FlagRequirement.Blocked,
                },
                description: "Builds this platform's folders instead of the shared ones.",
            },
        },
        {
            binName: undefined,
            packageJsonPath: undefined,
            importMeta: import.meta,
        },
    );
    const platform = readCurrentReleasePlatform();
    const folders = getEnumValues(ReleaseFolder).filter((folder) => {
        return isReleaseFolderPlatformSpecific[folder] === args.platformSpecific;
    });

    /** The notice names the Euro-Office version whose source a release must point to. */
    if (
        !(await readFile(buildLegalFilePath(LegalFile.Notice), 'utf8')).includes(
            `Euro-Office ${euroOfficeVersion.version}`,
        )
    ) {
        throw new Error(
            `${LegalFile.Notice} does not name Euro-Office ${euroOfficeVersion.version}. Update it to match vendor-layout.ts.`,
        );
    }

    const workDir = await mkdtemp(join(tmpdir(), 'office-vir-release-'));
    await mkdir(releaseAssetsDir, {
        recursive: true,
    });
    const assetPaths = await Promise.all(
        folders.map(async (folder) => {
            const assetPath = join(
                releaseAssetsDir,
                getReleaseAssetName({
                    folder,
                    platform,
                }),
            );
            await promisify(execFile)('tar', [
                '-czf',
                assetPath,
                '-C',
                check.isKeyOf(folder, builtReleaseFolderSources)
                    ? await builtReleaseFolderSources[folder](workDir)
                    : /**
                       * The installed server reads this folder under its `VendorDir` name, so the two
                       * names must match.
                       */
                      join(vendorRootDir, folder satisfies `${VendorDir}`),
                '.',
                /** The AGPL requires its text and the notices to travel with every copy. */
                '-C',
                dirname(buildLegalFilePath(LegalFile.License)),
                ...getEnumValues(LegalFile),
            ]);
            return assetPath;
        }),
    );
    log.success(`Built ${assetPaths.join(', ')}`);
    await rm(workDir, {
        recursive: true,
        force: true,
    });
    process.exit(0);
} catch (error) {
    log.error(error);
    process.exit(1);
}
