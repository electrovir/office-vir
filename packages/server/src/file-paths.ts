import {join, resolve} from 'node:path';
import {AppScript, ReleaseFolder} from 'office-vir';

declare global {
    /** Defined as `true` by the release build, which ships the browser scripts prebuilt. */
    var isOfficeVirRelease: boolean | undefined;
}

export const packageDir = resolve(import.meta.dirname, '..');

/**
 * Set by the launcher to the installed version's folder, which holds the vendored folders beside
 * the bundled app.
 */
export const vendorDirEnvVar = 'OFFICE_VIR_VENDOR_DIR';

/** Holds the Euro-Office pieces that `npm run fetch-vendor` downloads. */
export const vendorRootDir = process.env[vendorDirEnvVar] || join(packageDir, 'vendor');

/**
 * The templates are kept in the package in a checkout. A release unpacks them beside the vendored
 * folders.
 */
export const documentTemplatesDir = join(
    globalThis.isOfficeVirRelease ? vendorRootDir : packageDir,
    ReleaseFolder.DocumentTemplates,
);
export const newFileTemplateDir = join(documentTemplatesDir, 'new');

/** The license and notice files that ship in every release asset and that the about page serves. */
export enum LegalFile {
    License = 'LICENSE-AGPL',
    Notice = 'NOTICE.md',
}

/** A release keeps each {@link LegalFile} beside its bundled scripts. */
export function buildLegalFilePath(legalFile: LegalFile) {
    return join(globalThis.isOfficeVirRelease ? import.meta.dirname : packageDir, legalFile);
}

/** The app's icons, kept in the landing page's folder. */
export enum IconFile {
    Favicon = 'favicon.svg',
    /** A PNG with a background, because Safari's Add to Dock and iOS home screens ignore SVG icons. */
    AppIcon = 'app-icon.png',
}

/** A release keeps each {@link IconFile} beside its bundled scripts. */
export function buildIconFilePath(iconFile: IconFile) {
    return join(
        globalThis.isOfficeVirRelease ? import.meta.dirname : resolve(packageDir, '../../landing'),
        iconFile,
    );
}

export const generateFontsSourcePath = join(packageDir, 'src', 'generate-fonts.cpp');

/** Built by `npm run fetch-vendor` into the x2t folder, beside the libraries it links. */
export const generateFontsBinaryName = 'generate-fonts';

export const x2tBinaryName = 'x2t';

/** The name of each entry the server keeps in its data folder. */
export enum DataEntry {
    Documents = 'documents',
    Trash = 'trash',
    Secrets = 'secrets.json',
    Users = 'users.json',
    RemoteImages = 'remote-images',
    MarkdownHistory = 'markdown-history',
    Pglite = 'pglite',
    Runtime = 'runtime.json',
    /** Euro-Office's own storage folder. */
    AppData = 'App_Data',
}

/** The scripts this server bundles for browsers. */
export enum BrowserScript {
    MarkdownEditor = 'markdown-editor',
    EuroOfficeEditor = 'euro-office-editor',
    App = 'app',
}

/** The entry file in `src/browser` that each {@link BrowserScript} is bundled from. */
export function buildBrowserScriptEntryPath(script: BrowserScript) {
    return join(packageDir, 'src', 'browser', `${script}.ts`);
}

/** The file name of a {@link BrowserScript}'s bundle, beside the server's script in a release. */
export function buildBrowserBundleName(script: BrowserScript) {
    return `${script}.js`;
}

/** Where `npm run build-release` writes the release assets. */
export const releaseAssetsDir = join(packageDir, 'dist-release');

/** The source file each of the release's app scripts is bundled from. */
export const appScriptSourcePaths: Readonly<Record<AppScript, string>> = {
    [AppScript.Launcher]: join(packageDir, 'src', 'launcher', 'launcher.script.ts'),
    [AppScript.Server]: join(packageDir, 'src', 'server.script.ts'),
    [AppScript.AddUser]: join(packageDir, 'src', 'add-user.script.ts'),
    [AppScript.Converter]: join(packageDir, 'src', 'server', 'converter.script.ts'),
};
