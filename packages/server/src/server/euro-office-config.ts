// cspell:word onlyoffice
import {arrayToObject, getEnumValues, mapEnumToObject} from '@augment-vir/common';
import type {AnyDuration} from 'date-vir';
import {join} from 'node:path';
import {DataEntry, newFileTemplateDir, vendorRootDir, x2tBinaryName} from '../file-paths.js';
import {VendorDir, vendorDirSources} from '../vendor-layout.js';
import {buildRuntimeConfigPath} from './generated-fonts.js';
import {DocServiceSecret, type Secrets} from './secrets.js';
import {serverDir} from './server-require.js';

/** How long a queued task, such as a conversion, may run before it is retried. */
export const queueVisibilityTimeout = {
    seconds: 900,
} as const satisfies AnyDuration;

/**
 * Euro-Office's `config` overrides for one process with its state in `dataDir`, layered over
 * `Common/config/default.json`.
 */
export function defineEuroOfficeConfig({
    dataDir,
    port,
    internalOrigin,
    secrets,
}: Readonly<{
    dataDir: string;
    port: number;
    /** Where DocService reaches this process, the only private address it may request. */
    internalOrigin: string;
    secrets: Readonly<Secrets>;
}>) {
    const servedDirs = getEnumValues(VendorDir).filter((dir) => vendorDirSources[dir].isServed);

    return {
        log: {
            filePath: join(serverDir, 'Common', 'config', 'log4js', 'development.json'),
        },
        runtimeConfig: {
            filePath: buildRuntimeConfigPath(dataDir),
        },
        queue: {
            visibilityTimeout: queueVisibilityTimeout.seconds,
        },
        storage: {
            fs: {
                folderPath: join(dataDir, DataEntry.AppData),
                secretString: secrets.storage,
            },
        },
        services: {
            CoAuthoring: {
                server: {
                    port,
                    newFileTemplate: newFileTemplateDir,
                    documentFormatsFile: join(
                        vendorRootDir,
                        VendorDir.DocumentFormats,
                        'onlyoffice-docs-formats.json',
                    ),
                    static_content: arrayToObject(servedDirs, (dir) => {
                        return {
                            key: `/${dir}`,
                            value: {
                                path: join(vendorRootDir, dir),
                            },
                        };
                    }),
                },
                token: {
                    enable: {
                        browser: true,
                        request: {
                            inbox: true,
                            outbox: true,
                        },
                    },
                },
                secret: mapEnumToObject(DocServiceSecret, (secretType) => {
                    return {
                        string: secrets.docService[secretType],
                    };
                }),
                sql: {
                    type: 'postgres',
                },
            },
        },
        externalRequest: {
            directIfIn: {
                /**
                 * DocService loads documents from, and posts saves to, this same process. Every
                 * other request, such as an image a user inserts by URL, is refused a private
                 * address.
                 */
                allowList: [
                    `${internalOrigin}/`,
                ],
            },
        },
        license: {
            license_file: join(dataDir, 'license.lic'),
        },
        FileConverter: {
            converter: {
                presentationThemesDir: join(vendorRootDir, VendorDir.SlideThemes),
                x2tPath: join(vendorRootDir, VendorDir.X2t, x2tBinaryName),
                signingKeyStorePath: join(dataDir, 'signing-keystore.p12'),
                spawnOptions: {
                    env: {},
                },
            },
        },
        SpellChecker: {
            server: {
                dictDir: join(vendorRootDir, VendorDir.Dictionaries),
            },
        },
    };
}
