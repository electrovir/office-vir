import {check} from '@augment-vir/assert';
import {
    type AnyByteSize,
    HttpMethod,
    HttpStatus,
    log,
    type MaybePromise,
    removeSuffix,
    type SelectFrom,
} from '@augment-vir/common';
import type {AnyDuration} from 'date-vir';
import {type IncomingMessage, Server, type ServerResponse} from 'node:http';
import type {Socket} from 'node:net';
import type {Duplex} from 'node:stream';
import {type SecureContext, TLSSocket} from 'node:tls';
import {buildUrl, UrlEncoding} from 'url-vir';
import {WebSocketServer} from 'ws';
import {findDocumentId} from '../document-path.js';
import {vendorRootDir} from '../file-paths.js';
import {markdownSocketPath} from '../markdown-socket-route.js';
import {userRoles} from '../user-role.js';
import {aboutRoutes} from './about-routes.js';
import {appIconRoutes} from './app-icon-routes.js';
import {appPageRoutes} from './app-page-routes.js';
import {
    type AccessGrant,
    AppRoute,
    RequestError,
    RouteAccess,
    type RouteContext,
    type RouteDefinition,
} from './app-route.js';
import {isHttpsRequest} from './auth.js';
import {browserScriptRoutes} from './browser-bundles.js';
import {Editor} from './document-formats.js';
import {documentsRoutes} from './documents-routes.js';
import {serveEditorAsset} from './editor-assets.js';
import {canModifyPath, findSaveRefusal} from './file-permissions.js';
import {serveGeneratedFontFile} from './generated-font-files.js';
import {imageRoutes} from './image-routes.js';
import {libraryRoutes} from './library-routes.js';
import {loginRoutes} from './login-routes.js';
import {createMarkdownSessions, refuseMarkdownSocket} from './markdown-sessions.js';
import {findDocumentFromUrl} from './requested-paths.js';
import {settingsRoutes} from './settings-routes.js';
import {watchUsers} from './users.js';

const appRoutes = {
    ...loginRoutes,
    ...appPageRoutes,
    ...documentsRoutes,
    ...libraryRoutes,
    ...imageRoutes,
    ...browserScriptRoutes,
    ...settingsRoutes,
    ...aboutRoutes,
    ...appIconRoutes,
} as const satisfies Record<AppRoute, RouteDefinition>;

/**
 * The editors request their files under a cache-busting `/<version>-<hash>/` prefix, which nginx
 * strips in Euro-Office's packaged server.
 */
const versionPrefix = /^\/\d+\.\d+\.\d+[-.]\w+\//;

/**
 * DocService's stored-file links, which carry their own expiring signature. This server downloads
 * saved documents from them with no session.
 */
const signedLinkPrefixes = [
    '/cache/files/',
    '/storage-cache/files/',
];

/** The first byte of a TLS handshake. Plain http starts with a method name instead. */
const tlsHandshakeByte = 0x16;

/** How long a new connection may stay silent before it is dropped. */
const firstByteTimeout = {
    milliseconds: 30_000,
} as const satisfies AnyDuration;

/**
 * Hands `socket` to the http server wrapped in TLS when it starts a TLS handshake, and as it is
 * otherwise, so one port serves browsers over https and DocService over plain http.
 */
function acceptConnection({
    socket,
    secureContext,
    emitConnection,
}: Readonly<{
    socket: Socket;
    secureContext: SecureContext;
    emitConnection: (socket: Socket) => void;
}>) {
    /** A socket that errors before the http server has it would otherwise crash the process. */
    socket.on('error', () => {
        socket.destroy();
    });
    /**
     * The http server only starts its own timeouts once it has the socket, which is after the first
     * byte.
     */
    socket.setTimeout(firstByteTimeout.milliseconds, () => {
        socket.destroy();
    });
    socket.once('data', (firstChunk: Buffer) => {
        socket.setTimeout(0);
        socket.pause();
        socket.unshift(firstChunk);
        if (firstChunk[0] === tlsHandshakeByte) {
            emitConnection(
                new TLSSocket(socket, {
                    isServer: true,
                    secureContext,
                    ALPNProtocols: [
                        'http/1.1',
                    ],
                }),
            );
        } else {
            emitConnection(socket);
            /** The http server never reads a socket that was paused before it got it. */
            socket.resume();
        }
    });
}

/**
 * Sets `x-forwarded-proto` to the protocol `request` came over, replacing any the client sent.
 * DocService builds the links it gives editors from this header, so one the client sent would end
 * up in them.
 */
function setForwardedProto(request: SelectFrom<IncomingMessage, {headers: true; socket: true}>) {
    request.headers['x-forwarded-proto'] = isHttpsRequest(request) ? 'https' : 'http';
}

/**
 * Whether a page on another origin sent `request`. The session cookie's `SameSite` compares sites,
 * which ignore the port, so it still reaches this server from another app on the same host.
 */
function isCrossOrigin(request: Readonly<SelectFrom<IncomingMessage, {headers: true}>>) {
    return (
        !!request.headers.origin && URL.parse(request.headers.origin)?.host !== request.headers.host
    );
}

/**
 * Strips {@link versionPrefix}, in place since DocService reads the same request. Returns whether
 * the request had the prefix.
 */
export function stripVersionPrefix(request: SelectFrom<IncomingMessage, {url: true}>) {
    const originalUrl = request.url;
    request.url = originalUrl?.replace(versionPrefix, '/');
    return request.url !== originalUrl;
}

/** Sends a browser without a session to the login page, and anything else a 401. */
function rejectWithoutSession({request, response, url}: Readonly<RouteContext>) {
    if (request.method === HttpMethod.Get && request.headers.accept?.includes('text/html')) {
        response.writeHead(HttpStatus.Found, {
            location: buildUrl(
                AppRoute.Login,
                {
                    search: {
                        next: `${url.pathname}${url.search}`,
                    },
                },
                {
                    encoding: UrlEncoding.Encode,
                },
            ).href,
        });
    } else {
        response.writeHead(HttpStatus.Unauthorized);
    }
    response.end();
}

const accessChecks: {
    [Access in RouteAccess]: {
        findGrant(context: Readonly<RouteContext>): Promise<AccessGrant[Access] | undefined>;
        reject(context: Readonly<RouteContext>): MaybePromise<void>;
    };
} = {
    [RouteAccess.Public]: {
        findGrant() {
            return Promise.resolve({});
        },
        reject() {
            throw new Error('A public route was refused.');
        },
    },
    [RouteAccess.Session]: {
        async findGrant({request, authClient}) {
            return await authClient.findSessionUser(request);
        },
        reject: rejectWithoutSession,
    },
    [RouteAccess.Admin]: {
        async findGrant({request, authClient}) {
            const user = await authClient.findSessionUser(request);
            return user && userRoles[user.userRole].canManageUsers ? user : undefined;
        },
        async reject(context) {
            if (await context.authClient.findSessionUser(context.request)) {
                context.response
                    .writeHead(HttpStatus.Forbidden, {
                        'content-type': 'text/plain; charset=utf-8',
                    })
                    .end('Only an admin can do this.');
            } else {
                rejectWithoutSession(context);
            }
        },
    },
    [RouteAccess.DocService]: {
        async findGrant({request, authClient}) {
            const docServicePayload = await authClient.findDocServicePayload(request);
            return docServicePayload
                ? {
                      docServicePayload,
                  }
                : undefined;
        },
        reject({response}) {
            response.writeHead(HttpStatus.Unauthorized).end();
        },
    },
};

/** The route that serves `pathname`, or `undefined` when none does. */
function findAppRoute(pathname: string) {
    if (findDocumentId(pathname)) {
        return AppRoute.Document;
    }
    return check.isEnumValue(pathname, AppRoute) ? pathname : undefined;
}

/**
 * Serves `request` when it is for an {@link AppRoute} or an editor asset or font, redirecting a
 * route's path with a trailing slash to the one without. Every other non-administrative request
 * goes to DocService once it has a session or is a signed link.
 */
export async function routeRequest({
    forward,
    ...baseContext
}: Readonly<
    Omit<RouteContext, 'url'> & {
        forward: () => void;
    }
>) {
    const isVersioned = stripVersionPrefix(baseContext.request);
    const url = URL.parse(baseContext.request.url || '/', baseContext.internalOrigin);
    /** DocService exposes cluster controls under /internal without requiring an admin session. */
    if (!url || /^\/internal(?:\/|$)/iu.test(url.pathname)) {
        baseContext.response.writeHead(HttpStatus.NotFound).end();
        return;
    } else if (isCrossOrigin(baseContext.request)) {
        baseContext.response.writeHead(HttpStatus.Forbidden).end();
        return;
    }
    const context: RouteContext = {
        ...baseContext,
        url,
    };
    const trimmedPath = removeSuffix({
        value: url.pathname,
        suffix: '/',
    });
    if (trimmedPath !== url.pathname && findAppRoute(trimmedPath)) {
        baseContext.response
            .writeHead(HttpStatus.TemporaryRedirect, {
                location: `${trimmedPath}${url.search}`,
            })
            .end();
        return;
    }
    const appRoute = findAppRoute(url.pathname);
    if (appRoute) {
        const route: RouteDefinition = appRoutes[appRoute];
        const grant = await accessChecks[route.access].findGrant(context);
        if (!grant) {
            await accessChecks[route.access].reject(context);
            return;
        }
        try {
            /** Each grant came from the check for this route's own access. */
            await (
                route.handle satisfies RouteDefinition['handle'] as (
                    context: Readonly<RouteContext & AccessGrant[RouteAccess]>,
                ) => MaybePromise<void>
            )({
                ...context,
                ...grant,
            });
        } catch (error) {
            if (!(error instanceof RequestError) || context.response.headersSent) {
                throw error;
            }
            context.response
                .writeHead(error.status, {
                    'content-type': 'text/plain; charset=utf-8',
                })
                .end(error.message);
        }
    } else if (signedLinkPrefixes.some((prefix) => baseContext.request.url?.startsWith(prefix))) {
        forward();
    } else if (await baseContext.authClient.findSessionUser(baseContext.request)) {
        if (isVersioned && (await serveEditorAsset(context, vendorRootDir))) {
            return;
        }
        if (!(await serveGeneratedFontFile(context))) {
            forward();
        }
    } else {
        rejectWithoutSession(context);
    }
}

/** Bigger than a markdown file is expected to be, small enough that a message can't fill memory. */
const maxMarkdownMessageSize = {
    bytes: 16_777_216,
} as const satisfies AnyByteSize;

/**
 * Joins a WebSocket upgrade to the open markdown file its `name` query parameter names, as long as
 * the file still has the id in its `fileId` query parameter. A name that is not a markdown document
 * gets a 404. Browsers hide why an upgrade failed, so an editor whose file is gone is connected
 * just long enough to be told.
 */
async function upgradeMarkdownSocket({
    request,
    socket,
    head,
    url,
    dataDir,
    documentsDir,
    fileRecords,
    markdownSocketServer,
    markdownSessions,
    user,
}: Readonly<
    SelectFrom<
        RouteContext,
        {
            url: true;
            dataDir: true;
            documentsDir: true;
            fileRecords: true;
            markdownSessions: true;
        }
    > & {
        request: IncomingMessage;
        socket: Duplex;
        head: Buffer;
        markdownSocketServer: WebSocketServer;
        user: AccessGrant[RouteAccess.Session];
    }
>) {
    const document = await findDocumentFromUrl({
        documentsDir,
        url,
    });
    const fileId = url.searchParams.get('fileId');
    if (document?.format.editor !== Editor.Markdown || !fileId) {
        socket.end(`HTTP/1.1 ${HttpStatus.NotFound} Not Found\r\n\r\n`);
        return;
    }
    const refusal = await findSaveRefusal({
        path: document.name,
        fileId,
        editorNames: undefined,
        dataDir,
        documentsDir,
        fileRecords,
    });
    const isReadOnly = !(await canModifyPath({
        ...user,
        path: document.name,
        documentsDir,
        fileRecords,
    }));
    markdownSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
        if (refusal) {
            refuseMarkdownSocket(webSocket, refusal);
        } else {
            markdownSessions.connect({
                name: document.name,
                fileId,
                socket: webSocket,
                userName: user.userName,
                isReadOnly,
            });
        }
    });
}

/**
 * Routes every request DocService's HTTP server gets through {@link routeRequest}, and refuses
 * WebSocket upgrades without a session. An open WebSocket is closed once its session ends, such as
 * when its user is removed, or their password or role changes. Past that check, upgrades to the
 * markdown editor's socket are served here and every other one goes to DocService. DocService
 * creates its server itself, so this hooks every `http.Server` in the process.
 */
export function installRequestRouting({
    secureContext,
    ...params
}: Readonly<
    Omit<RouteContext, 'url' | 'request' | 'response' | 'markdownSessions'> & {
        /** Serves https beside plain http, and sends other machines' plain http requests to it. */
        secureContext: SecureContext | undefined;
    }
>) {
    const markdownSessions = createMarkdownSessions(params);
    /**
     * Every open WebSocket, markdown or DocService's, and the request that opened it with a
     * session.
     */
    const sessionSockets = new Map<Duplex, IncomingMessage>();
    watchUsers({
        dataDir: params.dataDir,
        async onChange() {
            await Promise.all(
                [...sessionSockets].map(
                    async ([
                        socket,
                        request,
                    ]) => {
                        if (!(await params.authClient.findSessionUser(request))) {
                            socket.destroy();
                        }
                    },
                ),
            );
        },
    });
    const markdownSocketServer = new WebSocketServer({
        noServer: true,
        maxPayload: maxMarkdownMessageSize.bytes,
    });
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Only ever invoked through `.call(this, ...)` with the emitting server.
    const originalEmit = Server.prototype.emit;
    Server.prototype.emit = function (this: Server, event: string | symbol, ...args: unknown[]) {
        if (event === 'connection' && secureContext) {
            acceptConnection({
                socket: args[0] satisfies unknown as Socket,
                secureContext,
                emitConnection: (socket) => originalEmit.call(this, event, socket),
            });
            return true;
        } else if (event === 'request') {
            const [
                request,
                response,
            ] = args satisfies unknown[] as [
                IncomingMessage,
                ServerResponse,
            ];
            if (
                secureContext &&
                !isHttpsRequest(request) &&
                /** DocService's own requests, to `internalOrigin`, come from this machine. */
                request.socket.remoteAddress !== request.socket.localAddress
            ) {
                response
                    .writeHead(HttpStatus.PermanentRedirect, {
                        location: `https://${request.headers.host || ''}${request.url || '/'}`,
                    })
                    .end();
                return true;
            }
            setForwardedProto(request);
            routeRequest({
                ...params,
                markdownSessions,
                request,
                response,
                forward: () => originalEmit.call(this, event, ...args),
            }).catch((error: unknown) => {
                if (!response.headersSent) {
                    response.writeHead(HttpStatus.InternalServerError);
                }
                response.end();
                log.error(error);
            });
            return true;
        } else if (event === 'upgrade') {
            const [
                request,
                socket,
                head,
            ] = args satisfies unknown[] as [
                IncomingMessage,
                Duplex,
                Buffer,
            ];
            if (isCrossOrigin(request)) {
                socket.end(`HTTP/1.1 ${HttpStatus.Forbidden} Forbidden\r\n\r\n`);
                return true;
            }
            stripVersionPrefix(request);
            setForwardedProto(request);
            params.authClient
                .findSessionUser(request)
                .then(async (user) => {
                    const url = URL.parse(request.url || '/', params.internalOrigin);
                    if (!user) {
                        socket.end(`HTTP/1.1 ${HttpStatus.Unauthorized} Unauthorized\r\n\r\n`);
                        return;
                    } else if (socket.destroyed) {
                        /** Its `close` already fired, so the listener below would never run. */
                        return;
                    }
                    sessionSockets.set(socket, request);
                    socket.once('close', () => {
                        sessionSockets.delete(socket);
                    });
                    if (url?.pathname === markdownSocketPath) {
                        await upgradeMarkdownSocket({
                            request,
                            socket,
                            head,
                            url,
                            dataDir: params.dataDir,
                            documentsDir: params.documentsDir,
                            fileRecords: params.fileRecords,
                            markdownSocketServer,
                            markdownSessions,
                            user,
                        });
                    } else {
                        originalEmit.call(this, event, ...args);
                    }
                })
                .catch((error: unknown) => {
                    socket.destroy();
                    log.error(error);
                });
            return true;
        } else {
            return originalEmit.call(this, event, ...args);
        }
    };

    return {
        async flushMarkdownDocuments() {
            await markdownSessions.flush();
        },
        hasOpenDocuments() {
            return (
                [...params.editingSessions.values()].some((session) => session.hasEditor) ||
                markdownSessions.hasOpenDocuments()
            );
        },
    };
}
