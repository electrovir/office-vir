import {assertWrap} from '@augment-vir/assert';
import {HttpMethod, HttpStatus, type PartialWithUndefined} from '@augment-vir/common';
import {PGlite} from '@electric-sql/pglite';
import {getNowInUtcTimezone, toJsDate} from 'date-vir';
import {SignJWT} from 'jose';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildUrl, UrlEncoding} from 'url-vir';
import {buildDocumentPath} from '../document-path.js';
import {DataEntry} from '../file-paths.js';
import {type LauncherCommand} from '../launcher/launcher-ipc.js';
import {type UserRole} from '../user-role.js';
import {PathMap} from '../util/path-map.js';
import {AppRoute, type EditingSession} from './app-route.js';
import {createAuthClient} from './auth.js';
import {createFileRecords} from './file-records.js';
import {createMarkdownLinkIndex} from './markdown-link-index.js';
import {createMarkdownSessions} from './markdown-sessions.js';
import {routeRequest} from './request-router.js';
import {DocServiceSecret, ensureSecrets} from './secrets.js';
import {createUpdateClient} from './update-client.js';
import {addUser, saveUser} from './users.js';

/**
 * Serves the app routes from a fresh data folder. Requests that would go to DocService get a
 * `forwarded <url>` body instead.
 */
async function startTestServer() {
    const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-routes-'));
    const documentsDir = join(dataDir, DataEntry.Documents);
    await mkdir(documentsDir);
    const secrets = await ensureSecrets(dataDir);
    const authClient = await createAuthClient({
        secrets,
        dataDir,
    });
    const editingSessions = new PathMap<EditingSession>();
    const database = new PGlite();
    const markdownLinks = await createMarkdownLinkIndex(database);
    const fileRecords = await createFileRecords(database);
    const markdownSessions = createMarkdownSessions({
        documentsDir,
        dataDir,
        fileRecords,
    });
    const launcherCommands: LauncherCommand[] = [];
    const updateClient = createUpdateClient((command) => launcherCommands.push(command));
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = buildUrl('http://127.0.0.1', {
        port: assertWrap.isNotString(assertWrap.isDefined(server.address())).port,
    }).origin;
    server.on('request', (request, response) => {
        routeRequest({
            request,
            response,
            dataDir,
            documentsDir,
            internalOrigin: origin,
            authClient,
            editingSessions,
            markdownSessions,
            markdownLinks,
            fileRecords,
            updateClient,
            forward() {
                response.end(`forwarded ${request.url}`);
            },
        }).catch(() => {
            if (!response.headersSent) {
                response.writeHead(HttpStatus.InternalServerError);
            }
            response.end();
        });
    });
    return {
        dataDir,
        documentsDir,
        origin,
        editingSessions,
        markdownSessions,
        fileRecords,
        updateClient,
        /** Everything the server sent to the launcher. */
        launcherCommands,
        /** Signs `payload` the way DocService signs its requests to load and save documents. */
        async signDocServiceToken(payload: Readonly<Record<string, unknown>>) {
            return await new SignJWT({
                payload,
            })
                .setProtectedHeader({
                    alg: 'HS256',
                })
                .setExpirationTime('5m')
                .sign(new TextEncoder().encode(secrets.docService[DocServiceSecret.Outbox]));
        },
        async close() {
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
            await database.close();
            await rm(dataDir, {
                recursive: true,
                force: true,
            });
        },
    };
}

export type TestServer = Awaited<ReturnType<typeof startTestServer>>;

export async function withTestServer(test: (testServer: TestServer) => Promise<void>) {
    const testServer = await startTestServer();
    try {
        await test(testServer);
    } finally {
        await testServer.close();
    }
}

export function buildRouteUrl({
    testServer,
    route,
    search,
}: Readonly<{
    testServer: TestServer;
    route: string;
    search?: Readonly<Record<string, string>> | undefined;
}>) {
    return buildUrl(
        testServer.origin,
        {
            pathname: route,
            search,
        },
        {
            encoding: UrlEncoding.Encode,
        },
    ).href;
}

/** The id of the file at `name`, recording the file first if office-vir has not seen it yet. */
export async function ensureFileId({
    testServer,
    name,
}: Readonly<{testServer: TestServer; name: string}>) {
    const [record] = await testServer.fileRecords.ensureRecords({
        files: [
            {
                path: name,
                createdAt: toJsDate(getNowInUtcTimezone()),
            },
        ],
        defaultOwnerName: 'alice',
    });
    return assertWrap.isDefined(record).id;
}

/** The path of the page that opens the file at `name`. */
export async function buildFileRoute(params: Readonly<{testServer: TestServer; name: string}>) {
    return buildDocumentPath(await ensureFileId(params));
}

/** A GET of one of the server's own routes, with the parts of the response that tests compare. */
export async function fetchText({
    headers,
    ...route
}: Readonly<
    Parameters<typeof buildRouteUrl>[0] & {
        headers: Readonly<Record<string, string>>;
    }
>) {
    const response = await fetch(buildRouteUrl(route), {
        headers,
    });
    return {
        status: response.status,
        contentType: response.headers.get('content-type'),
        body: await response.text(),
    };
}

/** POSTs `body` as JSON to one of the server's own routes, giving the status it answers with. */
export async function postJson({
    headers,
    body,
    ...route
}: Readonly<
    Parameters<typeof buildRouteUrl>[0] & {
        headers: Readonly<Record<string, string>>;
        body: unknown;
    }
>) {
    return (
        await fetch(buildRouteUrl(route), {
            method: HttpMethod.Post,
            headers,
            body: JSON.stringify(body),
        })
    ).status;
}

export async function logIn({
    testServer,
    userName,
    password,
    next,
}: Readonly<
    {
        testServer: TestServer;
        password: string;
    } & PartialWithUndefined<{
        /** Defaults to `alice`. */
        userName: string;
        next: string;
    }>
>) {
    return await fetch(
        buildRouteUrl({
            testServer,
            route: AppRoute.Login,
            search: next
                ? {
                      next,
                  }
                : undefined,
        }),
        {
            method: HttpMethod.Post,
            redirect: 'manual',
            body: new URLSearchParams({
                name: userName || 'alice',
                password,
            }),
        },
    );
}

/** The `cookie` request header a browser would send after `response`. */
export function buildCookieHeader(response: Readonly<Response>) {
    return response.headers
        .getSetCookie()
        .map((setCookie) => setCookie.split(';')[0])
        .join('; ');
}

/**
 * Saves the user `alice` and logs her in, giving the headers her browser would send after. Saved
 * first, she is an admin.
 */
export async function logInAlice(testServer: TestServer) {
    await saveUser({
        dataDir: testServer.dataDir,
        userName: 'alice',
        password: 'correct password',
    });
    return {
        cookie: buildCookieHeader(
            await logIn({
                testServer,
                password: 'correct password',
            }),
        ),
    };
}

/** Adds the user `bob` as `userRole` and logs him in. Call it after {@link logInAlice}. */
export async function logInBob({
    testServer,
    userRole,
}: Readonly<{testServer: TestServer; userRole: UserRole}>) {
    await addUser({
        dataDir: testServer.dataDir,
        fileRecords: testServer.fileRecords,
        userName: 'bob',
        password: 'bob password',
        userRole,
    });
    return {
        cookie: buildCookieHeader(
            await logIn({
                testServer,
                userName: 'bob',
                password: 'bob password',
            }),
        ),
    };
}
