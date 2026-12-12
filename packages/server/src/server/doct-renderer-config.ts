// cspell:word doctrenderer
import {join} from 'node:path';
import {vendorRootDir} from '../file-paths.js';
import {replaceFile} from '../util/replace-file.js';
import {VendorDir} from '../vendor-layout.js';
import {escapeHtml} from './html.js';

/**
 * Writes the `DoctRenderer.config` that x2t's `doctrenderer` reads from x2t's own folder. It holds
 * absolute paths, which only this install's folders and its live set of generated fonts can fill
 * in.
 */
export async function writeDoctRendererConfig(allFontsPath: string) {
    await replaceFile({
        filePath: join(vendorRootDir, VendorDir.X2t, 'DoctRenderer.config'),
        contents: [
            '<Settings>',
            `<file>${escapeHtml(join(vendorRootDir, VendorDir.Sdkjs, 'common', 'Native', 'native.js'))}</file>`,
            `<file>${escapeHtml(join(vendorRootDir, VendorDir.Sdkjs, 'common', 'Native', 'jquery_native.js'))}</file>`,
            `<allfonts>${escapeHtml(allFontsPath)}</allfonts>`,
            `<file>${escapeHtml(join(vendorRootDir, VendorDir.WebApps, 'vendor', 'xregexp', 'xregexp-all-min.js'))}</file>`,
            `<sdkjs>${escapeHtml(join(vendorRootDir, VendorDir.Sdkjs))}</sdkjs>`,
            `<dictionaries>${escapeHtml(join(vendorRootDir, VendorDir.Dictionaries))}</dictionaries>`,
            '</Settings>',
            '',
        ].join('\n'),
    });
}
