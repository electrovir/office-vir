import {type AnyByteSize, HttpMethod, HttpStatus} from '@augment-vir/common';
import type {IncomingMessage, ServerResponse} from 'node:http';
import {officeVirServerHeader} from 'office-vir';
import {AppRoute, RouteAccess, type RouteDefinition} from './app-route.js';
import {escapeHtml, pageStyle, sendHtml} from './html.js';

/** Far larger than any real login form, small enough that a huge body can't fill memory. */
const maxLoginBodySize = {
    bytes: 16_384,
} as const satisfies AnyByteSize;

/**
 * Where to go after logging in: the `next` query parameter when it is a path on this server, so a
 * login link can't send the user to another site.
 */
function readNextPath(url: Readonly<URL>) {
    const next = URL.parse(url.searchParams.get('next') || AppRoute.List, url.origin);
    /** `/.//evil.com` keeps this origin but resolves to the path `//evil.com`, another site. */
    return next?.origin === url.origin && !next.pathname.startsWith('//')
        ? `${next.pathname}${next.search}${next.hash}`
        : AppRoute.List;
}

/** The submitted login form, or `undefined` when the body is larger than {@link maxLoginBodySize}. */
async function readLoginForm(request: IncomingMessage) {
    const chunks: Buffer[] = [];
    /** Destroying the request would also close the socket before the 413 response is sent. */
    for await (const chunk of request.iterator({
        destroyOnReturn: false,
    })) {
        chunks.push(chunk);
        if (chunks.reduce((size, each) => size + each.byteLength, 0) > maxLoginBodySize.bytes) {
            return undefined;
        }
    }
    return new URLSearchParams(Buffer.concat(chunks).toString());
}

function sendLoginPage({
    response,
    url,
    isRefused,
}: Readonly<{
    response: ServerResponse;
    url: Readonly<URL>;
    isRefused: boolean;
}>) {
    response.setHeader('server', officeVirServerHeader);
    sendHtml(response, {
        title: 'Log in',
        status: isRefused ? HttpStatus.Unauthorized : HttpStatus.Ok,
        head: pageStyle,
        body: [
            '<main><h1>office-vir</h1>',
            `<form method="post" action="${escapeHtml(AppRoute.Login + url.search)}">`,
            isRefused ? '<p class="error">Wrong name or password.</p>' : '',
            '<label>Name <input name="name" autocomplete="username" required autofocus></label>',
            '<label>Password <input name="password" type="password" autocomplete="current-password" required></label>',
            '<button>Log in</button>',
            '</form></main>',
        ].join(''),
    });
}

/** Logs users in and out. */
export const loginRoutes = {
    [AppRoute.Login]: {
        access: RouteAccess.Public,
        async handle({request, response, url, authClient}) {
            if (request.method !== HttpMethod.Post) {
                sendLoginPage({
                    response,
                    url,
                    isRefused: false,
                });
                return;
            }
            const form = await readLoginForm(request);
            if (!form) {
                response
                    .writeHead(HttpStatus.PayloadTooLarge, {
                        connection: 'close',
                    })
                    .end();
                return;
            }
            const loginHeaders = await authClient.logIn({
                request,
                userName: form.get('name') || '',
                password: form.get('password') || '',
            });
            if (!loginHeaders) {
                sendLoginPage({
                    response,
                    url,
                    isRefused: true,
                });
                return;
            }
            response.writeHead(HttpStatus.SeeOther, {
                ...loginHeaders,
                location: readNextPath(url),
            });
            response.end();
        },
    },
    [AppRoute.Logout]: {
        access: RouteAccess.Public,
        handle({request, response, authClient}) {
            if (request.method !== HttpMethod.Post) {
                response.writeHead(HttpStatus.MethodNotAllowed).end();
                return;
            }
            response.writeHead(HttpStatus.SeeOther, {
                ...authClient.generateLogoutHeaders(request),
                location: AppRoute.Login,
            });
            response.end();
        },
    },
} as const satisfies Record<AppRoute.Login | AppRoute.Logout, RouteDefinition>;
