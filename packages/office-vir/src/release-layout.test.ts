import {assert} from '@augment-vir/assert';
import {OperatingSystem} from '@augment-vir/node';
import {describe, it} from '@augment-vir/test';
import {
    getReleaseAssetName,
    readServerOperatingSystem,
    ReleaseFolder,
    ReleasePlatform,
} from './release-layout.js';

describe(getReleaseAssetName.name, () => {
    it('names a platform only for folders that hold native code', () => {
        assert.deepEquals(
            [
                ReleaseFolder.X2t,
                ReleaseFolder.WebApps,
            ].map((folder) => {
                return getReleaseAssetName({
                    folder,
                    platform: ReleasePlatform.LinuxArm64,
                });
            }),
            [
                'x2t-linux-arm64.tgz',
                'web-apps.tgz',
            ],
        );
    });
});

describe(readServerOperatingSystem.name, () => {
    it('selects the host operating system and explains unsupported platforms', () => {
        const originalPlatform = process.platform;
        try {
            Object.defineProperty(process, 'platform', {
                value: 'linux',
            });
            assert.strictEquals(readServerOperatingSystem(), OperatingSystem.Linux);
            Object.defineProperty(process, 'platform', {
                value: 'win32',
            });
            assert.throws(readServerOperatingSystem, {
                matchMessage: 'Windows',
            });
            Object.defineProperty(process, 'platform', {
                value: 'freebsd',
            });
            assert.throws(readServerOperatingSystem, {
                matchMessage: 'no build for freebsd',
            });
        } finally {
            Object.defineProperty(process, 'platform', {
                value: originalPlatform,
            });
        }
    });
});
