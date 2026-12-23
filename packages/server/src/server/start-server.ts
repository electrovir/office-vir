// cspell:word createdb mlkem
import {log} from '@augment-vir/common';
import {PGlite} from '@electric-sql/pglite';
import {subscribe} from 'node:diagnostics_channel';
import {mkdir, readFile} from 'node:fs/promises';
import {Server} from 'node:net';
import {join} from 'node:path';
import {createSecureContext} from 'node:tls';
import {assertWrapValidShape, classShape, defineShape, optionalShape} from 'object-shape-tester';
import {hasErrorCode, type ServerOptions} from 'office-vir';
import {buildUrl} from 'url-vir';
import {DataEntry, vendorRootDir} from '../file-paths.js';
import {
    LauncherQuestion,
    type openDocumentsAnswerShape,
    ServerStart,
    type serverStartShape,
} from '../launcher/launcher-ipc.js';
import {PathMap} from '../util/path-map.js';
import {createAuthClient} from './auth.js';
import {startConverterProcess} from './converter-process.js';
import {lockDataDir, lockDir} from './data-dir-lock.js';
import {defineEuroOfficeConfig} from './euro-office-config.js';
import {createFileRecords} from './file-records.js';
import {watchFolders} from './font-watcher.js';
import {generateFonts, listFontFolders} from './generated-fonts.js';
import {readHttpsCertificate} from './https-certificate.js';
import {createMarkdownLinkIndex} from './markdown-link-index.js';
import {installModuleShims, installTokenShim} from './module-shims.js';
import {installRequestRouting} from './request-router.js';
import {ensureSecrets} from './secrets.js';
import {serverDir, serverRequire} from './server-require.js';
import {connectPgShim, Pool} from './shims/pg-shim.js';
import {TaskQueueMemory} from './shims/task-queue-shim.js';
import {createUpdateClient} from './update-client.js';
import {backfillUserRoles} from './users.js';

/** The parts of a `tracing:net.server.listen:asyncStart` message this server reads. */
const listenMessageShape = defineShape({
    server: classShape(Server),
    options: {
        port: optionalShape(0, {
            alsoUndefined: true,
        }),
    },
});

/**
 * Reports the {@link ServerStart} of DocService's server on `port` to the launcher. DocService
 * creates and starts that server itself, so it is caught through Node's `net.server.listen` tracing
 * channel. A taken port exits with an error, with or without a launcher.
 */
function reportServerStart(port: number) {
    subscribe('tracing:net.server.listen:asyncStart', (message) => {
        const {server, options} = assertWrapValidShape(
            message,
            listenMessageShape,
            undefined,
            "Node's listen tracing message changed, so the server can't report its start.",
        );
        if (options.port !== port) {
            return;
        }
        server.once('listening', () => {
            process.send?.({
                serverStart: ServerStart.Serving,
            } satisfies typeof serverStartShape.runtimeType);
        });
        server.once('error', (error) => {
            if (!hasErrorCode(error, 'EADDRINUSE')) {
                throw error;
            }
            log.error(`Port ${port} is in use by another program.`);
            if (process.send) {
                process.send(
                    {
                        serverStart: ServerStart.PortInUse,
                    } satisfies typeof serverStartShape.runtimeType,
                    () => process.exit(1),
                );
            } else {
                process.exit(1);
            }
        });
    });
}

/**
 * Runs Euro-Office's DocService in this process and its FileConverter in a child process that this
 * one restarts, with PGlite in place of PostgreSQL and in-memory queues in place of RabbitMQ.
 * Documents in `dataDir/documents` are listed at `/documents`.
 *
 * When run by the launcher, it reports its {@link ServerStart}, answers the launcher's
 * {@link LauncherQuestion}s, and follows and starts its update checks over IPC.
 */
export async function startServer({dataDir, port, httpsCertPath}: Readonly<ServerOptions>) {
    /**
     * A launcher that exits without stopping this server, such as mid-start, closes the channel. A
     * listener added after that would never run.
     */
    process.once('disconnect', () => {
        process.kill(process.pid, 'SIGTERM');
    });
    await lockDataDir(dataDir);
    /**
     * X2t reads its font list from one `DoctRenderer.config` inside the install, which each server
     * rewrites to point into its own data folder. A launcher claims the install for its server.
     */
    await lockDir(vendorRootDir);
    const documentsDir = join(dataDir, DataEntry.Documents);
    await mkdir(documentsDir, {
        recursive: true,
    });

    await backfillUserRoles(dataDir);
    const secrets = await ensureSecrets(dataDir);
    const internalOrigin = buildUrl('http://localhost', {
        port,
    }).origin;

    const fontFolders = listFontFolders();
    await generateFonts({
        dataDir,
        fontFolders,
    });
    await watchFolders({
        folders: fontFolders,
        settleDuration: {
            seconds: 5,
        },
        existenceCheckInterval: {
            minutes: 1,
        },
        async onSettled() {
            await generateFonts({
                dataDir,
                fontFolders,
            });
        },
    });

    installModuleShims({
        Pool,
        TaskQueue: TaskQueueMemory,
    });
    installTokenShim(dataDir);
    const database = new PGlite(join(dataDir, DataEntry.Pglite));
    await database.waitReady;
    await database.exec(
        await readFile(join(serverDir, 'schema', 'postgresql', 'createdb.sql'), 'utf8'),
    );
    connectPgShim(database);
    const updateClient = createUpdateClient((command) => process.send?.(command));
    const routing = installRequestRouting({
        dataDir,
        documentsDir,
        markdownLinks: await createMarkdownLinkIndex(database),
        fileRecords: await createFileRecords(database),
        authClient: await createAuthClient({
            secrets,
            dataDir,
        }),
        editingSessions: new PathMap(),
        updateClient,
        internalOrigin,
        secureContext: httpsCertPath
            ? createSecureContext({
                  ...(await readHttpsCertificate(httpsCertPath)),
                  /**
                   * Browsers only trust RSA and ECDSA certificates, but the key exchange can still
                   * resist quantum computers wherever the browser supports this hybrid.
                   */
                  ecdhCurve: 'X25519MLKEM768:X25519:P-256',
              })
            : undefined,
    });

    /** DocService crashes without one. */
    process.env.NODE_ENV = 'production';
    /**
     * Picks `config`'s per-environment file in place of `NODE_ENV`. `config` warns on any value
     * without a matching file except this one, and no `development.json` exists.
     */
    process.env.NODE_CONFIG_ENV = 'development';
    process.env.NODE_CONFIG_DIR = join(serverDir, 'Common', 'config');
    process.env.NODE_CONFIG = JSON.stringify(
        defineEuroOfficeConfig({
            dataDir,
            port,
            internalOrigin,
            secrets,
        }),
    );

    async function shutDown() {
        await routing.flushMarkdownDocuments();
        await database.close();
        process.exit(0);
    }
    /** The launcher stops this server with `SIGTERM`. Ctrl-C in a terminal sends `SIGINT`. */
    process.once('SIGTERM', shutDown);
    process.once('SIGINT', shutDown);
    process.on('message', (message) => {
        if (message === LauncherQuestion.HasOpenDocuments) {
            process.send?.({
                hasOpenDocuments: routing.hasOpenDocuments(),
            } satisfies typeof openDocumentsAnswerShape.runtimeType);
        }
        updateClient.handleMessage(message);
    });

    reportServerStart(port);
    process.chdir(join(serverDir, 'DocService'));
    startConverterProcess();
    serverRequire(join(serverDir, 'DocService', 'sources', 'server.js'));
}
