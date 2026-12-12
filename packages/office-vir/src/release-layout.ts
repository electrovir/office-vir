import {check} from '@augment-vir/assert';
import {getEnumValues} from '@augment-vir/common';
import {OperatingSystem} from '@augment-vir/node';

/**
 * The folders of an installed version, each unpacked from its own release asset. Every folder but
 * {@link ReleaseFolder.App} and {@link ReleaseFolder.DocumentTemplates} is one of the server's
 * vendored Euro-Office folders.
 *
 * @category Internal
 */
export enum ReleaseFolder {
    /** The server, its launcher, and its scripts, each bundled into one file. */
    App = 'app',
    /** Euro-Office's DocService, FileConverter, and Common, with their npm dependencies. */
    Server = 'server',
    /** Euro-Office's native document converter, and the font generator built beside it. */
    X2t = 'x2t',
    WebApps = 'web-apps',
    Sdkjs = 'sdkjs',
    SdkjsPlugins = 'sdkjs-plugins',
    Dictionaries = 'dictionaries',
    DocumentTemplates = 'document-templates',
    DocumentFormats = 'document-formats',
    CoreFonts = 'core-fonts',
}

/**
 * Whether each folder's asset is built once per {@link ReleasePlatform}, because it holds native
 * code.
 *
 * @category Internal
 */
export const isReleaseFolderPlatformSpecific: Readonly<Record<ReleaseFolder, boolean>> = {
    [ReleaseFolder.App]: false,
    /** DocService's `sharp` dependency is native. */
    [ReleaseFolder.Server]: true,
    [ReleaseFolder.X2t]: true,
    [ReleaseFolder.WebApps]: false,
    [ReleaseFolder.Sdkjs]: false,
    [ReleaseFolder.SdkjsPlugins]: false,
    [ReleaseFolder.Dictionaries]: false,
    [ReleaseFolder.DocumentTemplates]: false,
    [ReleaseFolder.DocumentFormats]: false,
    [ReleaseFolder.CoreFonts]: false,
};

/**
 * Every platform the server runs on, named as Node's `process.platform` and `process.arch` joined
 * by `-`. Euro-Office also builds for Windows, but the server doesn't run there. Browsers on
 * Windows still use it.
 *
 * @category Internal
 */
export enum ReleasePlatform {
    MacArm64 = 'darwin-arm64',
    LinuxX64 = 'linux-x64',
    LinuxArm64 = 'linux-arm64',
}

/**
 * The operating system of each {@link ReleasePlatform}.
 *
 * @category Internal
 */
export const releasePlatformOperatingSystems = {
    [ReleasePlatform.MacArm64]: OperatingSystem.Mac,
    [ReleasePlatform.LinuxX64]: OperatingSystem.Linux,
    [ReleasePlatform.LinuxArm64]: OperatingSystem.Linux,
} as const satisfies Readonly<Record<ReleasePlatform, OperatingSystem>>;

/**
 * The operating systems the server runs on.
 *
 * @category Internal
 */
export type ServerOperatingSystem = (typeof releasePlatformOperatingSystems)[ReleasePlatform];

/**
 * The {@link ReleasePlatform} of this machine.
 *
 * @category Internal
 * @throws When Euro-Office has no build for this machine.
 */
export function readCurrentReleasePlatform() {
    const platform = `${process.platform}-${process.arch}`;
    if (check.isEnumValue(platform, ReleasePlatform)) {
        return platform;
    } else if (process.platform === 'win32') {
        throw new Error(
            "office-vir's server doesn't run on Windows. Run it on macOS or Linux and open it from any browser.",
        );
    } else {
        throw new Error(
            `office-vir has no build for ${platform}. It runs on ${getEnumValues(ReleasePlatform).join(', ')}.`,
        );
    }
}

/**
 * This machine's {@link ServerOperatingSystem}.
 *
 * @category Internal
 * @throws When Euro-Office has no build for this machine.
 */
export function readServerOperatingSystem() {
    return releasePlatformOperatingSystems[readCurrentReleasePlatform()];
}

/**
 * The name of the release asset that `folder` is unpacked from, for `platform` when the folder
 * {@link isReleaseFolderPlatformSpecific is platform-specific}.
 *
 * @category Internal
 */
export function getReleaseAssetName({
    folder,
    platform,
}: Readonly<{
    folder: ReleaseFolder;
    platform: ReleasePlatform;
}>) {
    return isReleaseFolderPlatformSpecific[folder] ? `${folder}-${platform}.tgz` : `${folder}.tgz`;
}

/**
 * The scripts in {@link ReleaseFolder.App}, each bundled from the source file of the same name. A
 * running launcher starts newer releases' servers, so these names must never change.
 *
 * @category Internal
 */
export enum AppScript {
    /** Runs the server, and swaps in each new release once no document is open. */
    Launcher = 'launcher.script.js',
    Server = 'server.script.js',
    AddUser = 'add-user.script.js',
    /** Forked by the server to run Euro-Office's FileConverter. */
    Converter = 'converter.script.js',
}
