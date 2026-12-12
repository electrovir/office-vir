import {readCurrentReleasePlatform, ReleasePlatform} from 'office-vir';

/** The Euro-Office release every vendored piece comes from. */
export const euroOfficeVersion = {
    version: '9.3.8',
    buildNumber: 0,
    /** The `Euro-Office/server` commit that this version's `Euro-Office/DocumentServer` tag pins. */
    serverCommit: '2e7a2a131061b6cf867e18e9c8676d1623fd7308',
    /**
     * The `Euro-Office/core-fonts` commit that this version's `Euro-Office/DesktopEditors` tag
     * pins.
     */
    coreFontsCommit: '9cd64d6eedc72b75b7271f325f075cb8c73e59fa',
} as const;

/**
 * The downloads that vendored folders are copied out of, in download order. `DesktopMacArm64` comes
 * after `DocumentServerArm64` so its `SdkjsImages` and `SlideThemes` overlay the server package's
 * `Sdkjs`.
 */
export enum VendorSource {
    /** The `Euro-Office/server` source at {@link euroOfficeVersion.serverCommit}. */
    ServerSource = 'server-source',
    /** The DocumentServer Linux packages, which carry the built editors and a Linux x2t. */
    DocumentServerArm64 = 'document-server-arm64',
    DocumentServerX64 = 'document-server-x64',
    /** The desktop apps, which carry a native x2t. */
    DesktopMacArm64 = 'desktop-mac-arm64',
    /** The fonts the desktop app's font list was built with, beside the system's own. */
    CoreFonts = 'core-fonts',
}

/** The folders inside the vendor folder. */
export enum VendorDir {
    Server = 'server',
    X2t = 'x2t',
    WebApps = 'web-apps',
    Sdkjs = 'sdkjs',
    SdkjsPlugins = 'sdkjs-plugins',
    Dictionaries = 'dictionaries',
    DocumentFormats = 'document-formats',
    CoreFonts = 'core-fonts',
    /**
     * The desktop app's copies of these sdkjs folders, which add the generated slide themes and
     * their preview images to the server package's files.
     */
    SdkjsImages = 'sdkjs/common/Images',
    SlideThemes = 'sdkjs/slide/themes',
}

const documentServerConverterPath = 'var/www/euro-office/documentserver/server/FileConverter/bin';

/** Where x2t, with the libraries it links, sits for each platform. */
const x2tSources: Readonly<Record<ReleasePlatform, {source: VendorSource; path: string}>> = {
    [ReleasePlatform.MacArm64]: {
        source: VendorSource.DesktopMacArm64,
        path: 'Euro-Office.app/Contents/Resources/converter',
    },
    [ReleasePlatform.LinuxX64]: {
        source: VendorSource.DocumentServerX64,
        path: documentServerConverterPath,
    },
    [ReleasePlatform.LinuxArm64]: {
        source: VendorSource.DocumentServerArm64,
        path: documentServerConverterPath,
    },
};

/**
 * Where each vendored folder sits inside its download, for this machine's platform. `isServed`
 * folders are served to the browser at `/<folder>`.
 */
export const vendorDirSources: Readonly<
    Record<
        VendorDir,
        {
            source: VendorSource;
            path: string;
            isServed: boolean;
        }
    >
> = {
    [VendorDir.Server]: {
        source: VendorSource.ServerSource,
        path: '',
        isServed: false,
    },
    [VendorDir.X2t]: {
        ...x2tSources[readCurrentReleasePlatform()],
        isServed: false,
    },
    [VendorDir.Dictionaries]: {
        source: VendorSource.DesktopMacArm64,
        path: 'Euro-Office.app/Contents/Resources/dictionaries',
        isServed: true,
    },
    [VendorDir.WebApps]: {
        source: VendorSource.DocumentServerArm64,
        path: 'var/www/euro-office/documentserver/web-apps',
        isServed: true,
    },
    [VendorDir.Sdkjs]: {
        source: VendorSource.DocumentServerArm64,
        path: 'var/www/euro-office/documentserver/sdkjs',
        isServed: true,
    },
    [VendorDir.SdkjsPlugins]: {
        source: VendorSource.DocumentServerArm64,
        path: 'var/www/euro-office/documentserver/sdkjs-plugins',
        isServed: true,
    },
    [VendorDir.DocumentFormats]: {
        source: VendorSource.DocumentServerArm64,
        path: 'var/www/euro-office/documentserver/document-formats',
        isServed: false,
    },
    [VendorDir.CoreFonts]: {
        source: VendorSource.CoreFonts,
        path: '',
        isServed: false,
    },
    [VendorDir.SdkjsImages]: {
        source: VendorSource.DesktopMacArm64,
        path: 'Euro-Office.app/Contents/Resources/editors/sdkjs/common/Images',
        isServed: false,
    },
    [VendorDir.SlideThemes]: {
        source: VendorSource.DesktopMacArm64,
        path: 'Euro-Office.app/Contents/Resources/editors/sdkjs/slide/themes',
        isServed: false,
    },
};
