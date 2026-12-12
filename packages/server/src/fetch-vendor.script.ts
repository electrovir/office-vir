// cspell:words libgraphics commondefines documenteditor lgraphics libvips lockfiles mountpoint nobrowse pdfeditor presentationeditor spreadsheeteditor visioeditor
/**
 * Downloads the pinned Euro-Office release into `vendor/`, one folder per `VendorDir`, and prepares
 * each to run outside Euro-Office's Linux install.
 *
 * Usage: fetch-vendor [vendor-dir]...
 *
 * Replaces the named folders, or every folder when none is named. Opening the macOS desktop app
 * needs `hdiutil`, so only macOS can fetch the folders that come from it.
 */

import {awaitedForEach, extractErrorMessage, getEnumValues, log} from '@augment-vir/common';
import {downloadFile, OperatingSystem} from '@augment-vir/node';
import {parseArgs} from 'cli-vir';
import {execFile} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {promisify} from 'node:util';
import {readServerOperatingSystem, type ServerOperatingSystem} from 'office-vir';
import {buildUrl} from 'url-vir';
import {generateFontsBinaryName, generateFontsSourcePath, vendorRootDir} from './file-paths.js';
import {euroOfficeVersion, VendorDir, vendorDirSources, VendorSource} from './vendor-layout.js';

const execFileAsync = promisify(execFile);

const releaseTag = `v${euroOfficeVersion.version}`;

type OpenDownloadParams = Readonly<{downloadPath: string; workDir: string}>;

/** Unpacks a GitHub source archive, whose files all sit under one top-level folder. */
async function openSourceArchive({downloadPath, workDir}: OpenDownloadParams) {
    await execFileAsync('tar', [
        '-xzf',
        downloadPath,
        '--strip-components=1',
        '-C',
        workDir,
    ]);
    return {
        rootDir: workDir,
    };
}

/** A `.deb` is an `ar` archive whose `data.tar.*` member holds the installed files. */
async function openDebPackage({downloadPath, workDir}: OpenDownloadParams) {
    await execFileAsync(
        'ar',
        [
            '-x',
            downloadPath,
        ],
        {
            cwd: workDir,
        },
    );
    const dataTarName = (await readdir(workDir)).find((name) => {
        return name.startsWith('data.tar');
    });
    if (!dataTarName) {
        throw new Error(`No data.tar member in ${downloadPath}.`);
    }
    await execFileAsync('tar', [
        '-xf',
        join(workDir, dataTarName),
        '-C',
        workDir,
    ]);
    return {
        rootDir: workDir,
    };
}

function buildArchiveUrl({repo, commit}: Readonly<{repo: string; commit: string}>) {
    return buildUrl('https://github.com', {
        paths: [
            'Euro-Office',
            repo,
            'archive',
            `${commit}.tar.gz`,
        ],
    }).href;
}

function buildReleaseUrl({repo, assetName}: Readonly<{repo: string; assetName: string}>) {
    return buildUrl('https://github.com', {
        paths: [
            'Euro-Office',
            repo,
            'releases',
            'download',
            releaseTag,
            assetName,
        ],
    }).href;
}

const versionWithBuild = `${euroOfficeVersion.version}-${euroOfficeVersion.buildNumber}`;

const vendorSourceDownloads: Readonly<
    Record<
        VendorSource,
        {
            url: string;
            /** Measured from the download, so a changed or tampered file fails the fetch. */
            sha256: string;
            open: (params: OpenDownloadParams) => Promise<{
                /** The unpacked download, whose files stay readable until `close` cleans it up. */
                rootDir: string;
                close?: () => Promise<void>;
            }>;
        }
    >
> = {
    [VendorSource.ServerSource]: {
        url: buildArchiveUrl({
            repo: 'server',
            commit: euroOfficeVersion.serverCommit,
        }),
        sha256: 'ff351c5162e96b02bfe5df6425e660531430bdcee25727ff883d2a2a164ac1b4',
        open: openSourceArchive,
    },
    [VendorSource.DocumentServerArm64]: {
        url: buildReleaseUrl({
            repo: 'DocumentServer',
            assetName: `euro-office-documentserver_${versionWithBuild}_arm64.deb`,
        }),
        sha256: 'c40f9c6b66af792a051a41182b484a3237be6d0d677313759f6f985c06519255',
        open: openDebPackage,
    },
    [VendorSource.DocumentServerX64]: {
        url: buildReleaseUrl({
            repo: 'DocumentServer',
            assetName: `euro-office-documentserver_${versionWithBuild}_amd64.deb`,
        }),
        sha256: 'c22213cdaffafd6ac437f2138a174bad1472c8f659d9e833a1163cbb14114393',
        open: openDebPackage,
    },
    [VendorSource.DesktopMacArm64]: {
        url: buildReleaseUrl({
            repo: 'DesktopEditors',
            assetName: `Euro-Office-DesktopEditors-${versionWithBuild}-macos-arm64.dmg`,
        }),
        sha256: 'a98cbc6927f7adb94697d9ed2c3a18695eab97a0da860d289f80715ce0e596b5',
        async open({downloadPath, workDir}) {
            await execFileAsync('hdiutil', [
                'attach',
                '-nobrowse',
                '-readonly',
                '-mountpoint',
                workDir,
                downloadPath,
            ]);
            return {
                rootDir: workDir,
                async close() {
                    await execFileAsync('hdiutil', [
                        'detach',
                        workDir,
                    ]);
                },
            };
        },
    },
    [VendorSource.CoreFonts]: {
        url: buildArchiveUrl({
            repo: 'core-fonts',
            commit: euroOfficeVersion.coreFontsCommit,
        }),
        sha256: '63aab233f88e03f1d272deada4bdc6baac619b6e3422e5c185a8487f2680b701',
        open: openSourceArchive,
    },
};

const helpEditors = [
    'documenteditor',
    'spreadsheeteditor',
    'presentationeditor',
    'pdfeditor',
    'visioeditor',
];

/**
 * Each operating system's compiler, and the arguments that link `generate-fonts` against the
 * `graphics` library in the x2t folder `dir`.
 */
const generateFontsCompilers: Readonly<
    Record<ServerOperatingSystem, {compiler: string; buildLinkArgs: (dir: string) => string[]}>
> = {
    [OperatingSystem.Mac]: {
        compiler: 'clang++',
        buildLinkArgs() {
            return [
                '-lgraphics',
                '-Wl,-rpath,@loader_path',
            ];
        },
    },
    [OperatingSystem.Linux]: {
        compiler: 'g++',
        buildLinkArgs(dir) {
            return [
                /** The package ships `libgraphics.so` with no `lib*.so` symlink for `-lgraphics`. */
                '-l:libgraphics.so',
                '-Wl,-rpath,$ORIGIN',
                /** Lets the linker find the libraries `libgraphics.so` itself links. */
                `-Wl,-rpath-link,${dir}`,
            ];
        },
    },
};

/** Builds `generate-fonts` into the x2t folder `dir`, linked against the `graphics` library there. */
async function compileGenerateFonts(dir: string) {
    const build = generateFontsCompilers[readServerOperatingSystem()];
    await execFileAsync(build.compiler, [
        '-std=c++17',
        /** For `std::wstring_convert`, which has no standard replacement. */
        '-Wno-deprecated-declarations',
        generateFontsSourcePath,
        '-o',
        join(dir, generateFontsBinaryName),
        `-L${dir}`,
        ...build.buildLinkArgs(dir),
    ]);
}

/** Adapts each vendored folder, once copied, to run outside Euro-Office's Linux install. */
const prepareVendorDir: Readonly<
    Record<VendorDir, ((params: Readonly<{dir: string}>) => Promise<void>) | undefined>
> = {
    async [VendorDir.Server]({dir}) {
        /** Euro-Office's release build stamps these the same way. */
        const commonDefinesPath = join(dir, 'Common', 'sources', 'commondefines.js');
        const commonDefines = await readFile(commonDefinesPath, 'utf8');
        const stamped = commonDefines
            .replace(
                /const buildVersion = '[^']*';/,
                `const buildVersion = '${euroOfficeVersion.version}';`,
            )
            .replace(
                /const buildNumber = \d+;/,
                `const buildNumber = ${euroOfficeVersion.buildNumber};`,
            );
        if (
            !stamped.includes(`const buildVersion = '${euroOfficeVersion.version}';`) ||
            !stamped.includes(`const buildNumber = ${euroOfficeVersion.buildNumber};`)
        ) {
            throw new Error(`Failed to stamp the version into ${commonDefinesPath}.`);
        }
        await writeFile(commonDefinesPath, stamped);

        await awaitedForEach(
            [
                'Common',
                'DocService',
                'FileConverter',
            ],
            async (packageName) => {
                /** Not `npm ci`: npm 12 rejects these packages' version 1 lockfiles for it. */
                await execFileAsync(
                    'npm',
                    [
                        'install',
                        '--ignore-scripts',
                        '--no-audit',
                        '--no-fund',
                    ],
                    {
                        cwd: join(dir, packageName),
                    },
                );
            },
        );
        /**
         * Sharp's install script, run by hand, since the installs above run no dependency's
         * scripts.
         */
        const sharpDir = join(dir, 'DocService', 'node_modules', 'sharp');
        await awaitedForEach(
            [
                [
                    'node',
                    'install/libvips',
                ],
                [
                    'node',
                    'install/dll-copy',
                ],
                [
                    'node',
                    join(sharpDir, '..', 'prebuild-install', 'bin.js'),
                ],
            ] as const,
            async ([
                command,
                ...args
            ]) => {
                await execFileAsync(command, args, {
                    cwd: sharpDir,
                });
            },
        );
    },
    async [VendorDir.X2t]({dir}) {
        /** The desktop app's new-file templates, which the server takes from document-templates. */
        await rm(join(dir, 'templates'), {
            recursive: true,
            force: true,
        });
        /**
         * The server runs this at each start, since the desktop app's own font list comes from its
         * CI machine. It sits beside `libgraphics`, which it links against.
         */
        await compileGenerateFonts(dir);
    },
    async [VendorDir.WebApps]({dir}) {
        /**
         * Euro-Office's Linux install fills in this cache buster, so browsers refetch the editors
         * after an update.
         */
        const apiTemplatePath = join(dir, 'apps', 'api', 'documents', 'api.js.tpl');
        await writeFile(
            join(dir, 'apps', 'api', 'documents', 'api.js'),
            (await readFile(apiTemplatePath, 'utf8')).replaceAll(
                '{{HASH_POSTFIX}}',
                randomBytes(8).toString('hex'),
            ),
        );
        await rm(apiTemplatePath);
        /** The help pages make requests outside this server. */
        await Promise.all(
            helpEditors.map((editor) => {
                return rm(join(dir, 'apps', editor, 'main', 'resources', 'help'), {
                    recursive: true,
                    force: true,
                });
            }),
        );
    },
    [VendorDir.Sdkjs]: undefined,
    [VendorDir.SdkjsPlugins]: undefined,
    [VendorDir.Dictionaries]: undefined,
    [VendorDir.DocumentFormats]: undefined,
    [VendorDir.CoreFonts]: undefined,
    [VendorDir.SdkjsImages]: undefined,
    [VendorDir.SlideThemes]: undefined,
};

/** Downloads one source and copies each of `vendorDirs` it provides into `vendor/`. */
async function fetchVendorSource({
    source,
    vendorDirs,
    workDir,
}: Readonly<{source: VendorSource; vendorDirs: ReadonlyArray<VendorDir>; workDir: string}>) {
    const downloadPath = join(workDir, `${source}.download`);
    const openDir = join(workDir, source);
    await mkdir(openDir);
    log.info(`Downloading ${vendorSourceDownloads[source].url}`);
    await downloadFile({
        url: vendorSourceDownloads[source].url,
        writePath: downloadPath,
    });
    const hash = createHash('sha256');
    await pipeline(createReadStream(downloadPath), hash);
    const sha256 = hash.digest('hex');
    if (sha256 !== vendorSourceDownloads[source].sha256) {
        throw new Error(
            `${vendorSourceDownloads[source].url} has sha256 ${sha256}, not the pinned ${vendorSourceDownloads[source].sha256}.`,
        );
    }
    const opened = await vendorSourceDownloads[source].open({
        downloadPath,
        workDir: openDir,
    });
    try {
        await Promise.all(
            vendorDirs
                .filter((vendorDir) => vendorDirSources[vendorDir].source === source)
                .map(async (vendorDir) => {
                    await cp(
                        join(opened.rootDir, vendorDirSources[vendorDir].path),
                        join(vendorRootDir, vendorDir),
                        {
                            recursive: true,
                            verbatimSymlinks: true,
                        },
                    );
                }),
        );
    } finally {
        await opened.close?.();
    }
}

const workDir = await mkdtemp(join(tmpdir(), 'office-vir-vendor-'));
try {
    const args = parseArgs(
        process.argv,
        {
            vendorDirs: {
                position: {
                    rest: true,
                },
                type: VendorDir,
            },
        },
        {
            binName: undefined,
            packageJsonPath: undefined,
            importMeta: import.meta,
        },
    );
    /** A folder selects the folders nested in it too. */
    const selectedVendorDirs = args.vendorDirs.length
        ? getEnumValues(VendorDir).filter((vendorDir) => {
              return args.vendorDirs.some((selected) => {
                  return vendorDir === selected || vendorDir.startsWith(`${selected}/`);
              });
          })
        : getEnumValues(VendorDir);

    await Promise.all(
        selectedVendorDirs.map(async (vendorDir) => {
            await rm(join(vendorRootDir, vendorDir), {
                recursive: true,
                force: true,
            });
        }),
    );
    await mkdir(vendorRootDir, {
        recursive: true,
    });
    /** One download at a time, to stay well inside GitHub's rate limits. */
    await awaitedForEach(
        getEnumValues(VendorSource).filter((source) => {
            return selectedVendorDirs.some((vendorDir) => {
                return vendorDirSources[vendorDir].source === source;
            });
        }),
        async (source) => {
            await fetchVendorSource({
                source,
                vendorDirs: selectedVendorDirs,
                workDir,
            });
        },
    );
    await Promise.all(
        selectedVendorDirs.map(async (vendorDir) => {
            return await prepareVendorDir[vendorDir]?.({
                dir: join(vendorRootDir, vendorDir),
            });
        }),
    );
    log.success(
        `Euro-Office ${euroOfficeVersion.version} ${selectedVendorDirs.join(', ')} is in ${vendorRootDir}.`,
    );
    await rm(workDir, {
        recursive: true,
        force: true,
    });
    process.exit(0);
} catch (error) {
    log.error(`${extractErrorMessage(error)}\nKept the downloads in ${workDir}.`);
    process.exit(1);
}
