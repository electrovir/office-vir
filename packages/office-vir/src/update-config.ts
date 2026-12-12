import {mapEnumToObject} from '@augment-vir/common';
import {join} from 'node:path';
import {ForgeType, getAssetDir, type ReleaseVersion, type UpdateConfig} from 'update-vir';
import {
    type AppScript,
    getReleaseAssetName,
    readCurrentReleasePlatform,
    ReleaseFolder,
} from './release-layout.js';

/**
 * How office-vir installs, activates, and rolls back its releases with `update-vir`. Every
 * installed version holds one folder per {@link ReleaseFolder}.
 *
 * @category Internal
 * @throws When Euro-Office has no build for this machine.
 */
export function getOfficeVirUpdateConfig() {
    const platform = readCurrentReleasePlatform();
    return {
        appName: 'office-vir',
        forge: {
            forgeType: ForgeType.Github,
            owner: 'electrovir',
            name: 'office-vir',
        },
        publicKey:
            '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',
        assets: mapEnumToObject(ReleaseFolder, (folder) => {
            return getReleaseAssetName({
                folder,
                platform,
            });
        }),
    } as const satisfies UpdateConfig;
}

/**
 * Where `script` of an installed `version` is. It only exists once `version` is installed.
 *
 * @category Util
 */
export function getAppScriptPath({
    version,
    script,
}: Readonly<{
    version: ReleaseVersion;
    script: AppScript;
}>) {
    return join(
        getAssetDir({
            config: getOfficeVirUpdateConfig(),
            version,
            folder: ReleaseFolder.App,
        }),
        script,
    );
}
