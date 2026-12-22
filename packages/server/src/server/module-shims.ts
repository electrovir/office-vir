import {createRequire, Module} from 'node:module';
import {join} from 'node:path';
import {RequestFilteringHttpAgent, RequestFilteringHttpsAgent} from 'request-filtering-agent';
import {serverDir, serverRequire} from './server-require.js';
import {defaults, types} from './shims/pg-shim.js';
import {PubsubMemory} from './shims/pubsub-shim.js';
import {createTokenShim} from './shims/token-shim.js';

/** Resolves modules the way DocService's main file does. */
const docServiceRequire = createRequire(
    join(serverDir, 'DocService', 'sources', 'DocsCoServer.js'),
);

/** Makes every later `require` of `filename` return `exports`. */
function cacheModule({filename, exports}: Readonly<{filename: string; exports: unknown}>) {
    const shim = new Module(filename);
    shim.filename = filename;
    shim.exports = exports;
    shim.loaded = true;
    serverRequire.cache[filename] = shim;
}

/** Makes DocService refuse editor tokens from before their user's password or role last changed. */
export function installTokenShim(dataDir: string) {
    cacheModule({
        filename: docServiceRequire.resolve('jsonwebtoken'),
        exports: createTokenShim({
            jsonWebToken: docServiceRequire('jsonwebtoken'),
            dataDir,
        }),
    });
}

/**
 * Makes Euro-Office load the shims instead of PostgreSQL's and RabbitMQ's clients, and a newer
 * `request-filtering-agent`, by caching each shim under the file Euro-Office would otherwise load.
 * The shims stay the same module instances this process imports, so they share state with it. The
 * caller picks the `Pool` and `TaskQueue`: the in-memory ones, or the ones that forward to another
 * process.
 */
export function installModuleShims({
    Pool,
    TaskQueue,
}: Readonly<{
    Pool: unknown;
    TaskQueue: unknown;
}>) {
    [
        {
            filename: createRequire(
                join(
                    serverDir,
                    'DocService',
                    'sources',
                    'databaseConnectors',
                    'postgreConnector.js',
                ),
            ).resolve('pg'),
            exports: {
                Pool,
                types,
                defaults,
            },
        },
        {
            /**
             * Resolved, as Node caches a module under its real path, which differs from `serverDir`
             * when the install sits behind a symlink.
             */
            filename: serverRequire.resolve(
                join(serverDir, 'DocService', 'sources', 'pubsubRabbitMQ.js'),
            ),
            exports: PubsubMemory,
        },
        {
            filename: serverRequire.resolve(
                join(serverDir, 'Common', 'sources', 'taskqueueRabbitMQ.js'),
            ),
            exports: TaskQueue,
        },
        {
            filename: createRequire(join(serverDir, 'Common', 'sources', 'utils.js')).resolve(
                'request-filtering-agent',
            ),
            /**
             * Euro-Office's 1.0.5 checks an IP address URL only once connected to it, which tells a
             * user whether a private port is open.
             */
            exports: {
                RequestFilteringHttpAgent,
                RequestFilteringHttpsAgent,
            },
        },
    ].forEach(cacheModule);
}
