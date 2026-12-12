import {check} from '@augment-vir/assert';
import {convertByteSize, createUuidV4, log, measureExecutionDuration} from '@augment-vir/common';
import {OperatingSystem, readFileIfExists} from '@augment-vir/node';
import {convertDuration} from 'date-vir';
import {execFile} from 'node:child_process';
import {lstat, mkdir, readdir, rm} from 'node:fs/promises';
import {homedir} from 'node:os';
import {basename, join} from 'node:path';
import {promisify} from 'node:util';
import {defineShape, parseJsonWithShape} from 'object-shape-tester';
import {readServerOperatingSystem, type ServerOperatingSystem} from 'office-vir';
import {DataEntry, generateFontsBinaryName, vendorRootDir} from '../file-paths.js';
import {filterExistingFolders} from '../util/existing-folders.js';
import {replaceFile} from '../util/replace-file.js';
import {VendorDir} from '../vendor-layout.js';
import {writeDoctRendererConfig} from './doct-renderer-config.js';

const execFileAsync = promisify(execFile);

const fontFolderLists: Readonly<Record<ServerOperatingSystem, ReadonlyArray<string>>> = {
    [OperatingSystem.Mac]: [
        '/System/Library/Fonts',
        '/Library/Fonts',
        join(homedir(), 'Library', 'Fonts'),
    ],
    [OperatingSystem.Linux]: [
        '/usr/share/fonts',
        '/usr/local/share/fonts',
        join(homedir(), '.local', 'share', 'fonts'),
    ],
};

/** The folders that the generated fonts are made from, whether or not they exist. */
export function listFontFolders() {
    return [
        ...fontFolderLists[readServerOperatingSystem()],
        join(vendorRootDir, VendorDir.CoreFonts),
    ];
}

/**
 * The files inside one set of generated fonts. The set's folder holds x2t's `AllFonts.js` and
 * `font_selection.bin`, so it is FileConverter's `fontDir`.
 */
export function buildFontSetPaths(setDir: string) {
    return {
        /** X2t's `AllFonts.js`, which lists every font file the set came from. */
        x2tAllFontsPath: join(setDir, 'AllFonts.js'),
        /** The font picker's thumbnail images. */
        thumbnailsDir: join(setDir, 'Images'),
    };
}

/** Starts the name of every folder in `dataDir` that holds one set of generated fonts. */
const fontSetPrefix = 'fonts-';

/** Whether `name` is the name `generateFonts` gives a set's folder. */
export function isFontSetName(name: string) {
    return name.startsWith(fontSetPrefix) && check.isUuid(name.slice(fontSetPrefix.length));
}

/**
 * The part of DocService's runtime config this server writes. FileConverter rereads the file when
 * it changes, so it also says which set of generated fonts is live.
 */
const runtimeConfigShape = defineShape({
    FileConverter: {
        converter: {
            fontDir: '',
        },
    },
});

/** DocService's runtime config file. */
export function buildRuntimeConfigPath(dataDir: string) {
    return join(dataDir, DataEntry.Runtime);
}

/** The folder of the live set of generated fonts, or `undefined` before the first set is made. */
export async function findLiveFontSetDir(dataDir: string) {
    const contents = await readFileIfExists(buildRuntimeConfigPath(dataDir));
    return contents
        ? parseJsonWithShape(contents, runtimeConfigShape).FileConverter.converter.fontDir
        : undefined;
}

/**
 * Generates fonts from `fontFolders` into a new set and makes it live, so readers see the old set
 * or the new one, never a mix. The set that was live before is kept, since a reader may still be in
 * it, and every older set is removed. Folders that don't exist are skipped.
 */
export async function generateFonts({
    dataDir,
    fontFolders,
}: Readonly<{dataDir: string; fontFolders: ReadonlyArray<string>}>) {
    const previousSetDir = await findLiveFontSetDir(dataDir);
    const nextSetName = `${fontSetPrefix}${createUuidV4()}`;
    const nextSetDir = join(dataDir, nextSetName);
    const next = buildFontSetPaths(nextSetDir);
    await mkdir(next.thumbnailsDir, {
        recursive: true,
    });

    const existingFolders = await filterExistingFolders(fontFolders);
    const generationDuration = await measureExecutionDuration(async () => {
        await execFileAsync(
            join(vendorRootDir, VendorDir.X2t, generateFontsBinaryName),
            [
                nextSetDir,
                next.x2tAllFontsPath,
                next.thumbnailsDir,
                ...existingFolders,
            ],
            {
                maxBuffer: convertByteSize(
                    {
                        megabytes: 64,
                    },
                    {
                        bytes: true,
                    },
                ).bytes,
            },
        );
    });
    /**
     * Each reader is pointed at the set's own folder, by replacing a plain file. Swapping a link to
     * it instead makes macOS briefly fail lookups through the link.
     */
    await writeDoctRendererConfig(next.x2tAllFontsPath);
    await replaceFile({
        filePath: buildRuntimeConfigPath(dataDir),
        contents: JSON.stringify({
            FileConverter: {
                converter: {
                    fontDir: nextSetDir,
                },
            },
        } satisfies typeof runtimeConfigShape.runtimeType),
    });
    await removeFontSets({
        dataDir,
        keptSetNames: [
            nextSetName,
            previousSetDir && basename(previousSetDir),
        ],
    });
    const generationSeconds = convertDuration(generationDuration, {
        seconds: true,
    }).seconds;
    log.info(
        `Generated fonts from ${existingFolders.length} folders in ${generationSeconds.toFixed(1)}s.`,
    );
}

/** Removes every set of generated fonts in `dataDir` but `keptSetNames`, including unfinished ones. */
export async function removeFontSets({
    dataDir,
    keptSetNames,
}: Readonly<{dataDir: string; keptSetNames: ReadonlyArray<string | undefined>}>) {
    await Promise.all(
        (
            await readdir(dataDir, {
                withFileTypes: true,
            })
        )
            .filter((entry) => {
                return (
                    entry.isDirectory() &&
                    isFontSetName(entry.name) &&
                    !keptSetNames.includes(entry.name)
                );
            })
            .map(async ({name}) => {
                const setDir = join(dataDir, name);
                const thumbnails = await lstat(buildFontSetPaths(setDir).thumbnailsDir).catch(
                    () => undefined,
                );
                if (!thumbnails?.isDirectory()) {
                    return;
                }
                await rm(setDir, {
                    recursive: true,
                    force: true,
                });
            }),
    );
}
