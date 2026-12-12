import {createRequire} from 'node:module';
import {join} from 'node:path';
import {vendorRootDir} from '../file-paths.js';
import {VendorDir} from '../vendor-layout.js';

export const serverDir = join(vendorRootDir, VendorDir.Server);

/** Loads modules from DocService's own install, so shims share DocService's `config` instance. */
export const serverRequire = createRequire(join(serverDir, 'DocService', 'package.json'));
