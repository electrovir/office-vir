import {assert} from '@augment-vir/assert';
import {getEnumValues} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {BrowserScript} from '../file-paths.js';
import {bundleBrowserScript} from './browser-bundles.js';

describe(bundleBrowserScript.name, () => {
    it('bundles no static import of a Node built-in', async () => {
        const bundles = await Promise.all(getEnumValues(BrowserScript).map(bundleBrowserScript));

        assert.deepEquals(
            bundles.map((bundle) => /(?:from|import)\s*["']node:/.test(bundle)),
            bundles.map(() => false),
        );
    });
});
