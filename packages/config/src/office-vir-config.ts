import {defineShape, optionalShape} from 'object-shape-tester';

/**
 * Validates an office-vir config file: the file `office-vir --config` reads.
 *
 * @category Main
 */
export const officeVirConfigShape = defineShape({
    /** The port to serve on. */
    port: optionalShape(0, {
        alsoUndefined: true,
    }),
    /** The folder that holds documents and server state. A relative path is relative to the file. */
    dataDir: optionalShape('', {
        alsoUndefined: true,
    }),
    /**
     * The certificate to serve https with, its key beside it with a `.key` extension. A relative
     * path is relative to the file.
     */
    httpsCert: optionalShape('', {
        alsoUndefined: true,
    }),
});

/**
 * What an office-vir config file holds. Every setting is optional.
 *
 * @category Main
 * @example
 *
 * ```ts
 * import {type OfficeVirConfig} from '@office-vir/config';
 *
 * export default {
 *     port: 8231,
 *     dataDir: 'shared-office',
 * } satisfies OfficeVirConfig;
 * ```
 */
export type OfficeVirConfig = typeof officeVirConfigShape.runtimeType;
