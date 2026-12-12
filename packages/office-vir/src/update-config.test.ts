import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {join, relative} from 'node:path';
import {getVersionDir, toReleaseVersion} from 'update-vir';
import {AppScript, ReleaseFolder} from './release-layout.js';
import {getAppScriptPath, getOfficeVirUpdateConfig} from './update-config.js';

describe(getAppScriptPath.name, () => {
    it('resolves a script inside the app folder of the requested installed version', () => {
        const version = toReleaseVersion('v1.2.3');
        assert.strictEquals(
            relative(
                getVersionDir({
                    config: getOfficeVirUpdateConfig(),
                    version,
                }),
                getAppScriptPath({
                    version,
                    script: AppScript.Launcher,
                }),
            ),
            join(ReleaseFolder.App, AppScript.Launcher),
        );
    });
});
