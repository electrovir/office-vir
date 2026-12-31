import {check} from '@augment-vir/assert';
import {type SelectFrom} from '@augment-vir/common';
import {
    AuthCookie,
    type CookieParams,
    type CreateJwtParams,
    generateLogoutHeaders,
    generateSuccessfulLoginHeaders,
    insecureExtractUserIdFromCookieAlone,
    parseJwtKeys,
    readCookieValue,
    resolveCookieName,
} from 'auth-vir';
import type {AnyDuration} from 'date-vir';
import {jwtVerify, SignJWT} from 'jose';
import type {IncomingMessage} from 'node:http';
import {TLSSocket} from 'node:tls';
import {createLoginLimiter} from './login-limiter.js';
import {DocServiceSecret, type Secrets} from './secrets.js';
import {findSessionUser, isUserPassword} from './users.js';

const sessionDuration = {
    days: 30,
} as const satisfies AnyDuration;

/** The parts of a request that say which session it carries and whether it came over https. */
type SessionRequest = Readonly<
    SelectFrom<
        IncomingMessage,
        {
            headers: true;
            socket: true;
        }
    >
>;

/**
 * Whether the browser reached this server over https. Only then is the session cookie secure. Plain
 * http can't carry a secure cookie.
 */
export function isHttpsRequest(request: SessionRequest) {
    return request.socket instanceof TLSSocket;
}

/**
 * The cookie settings for `request`: the session cookie is scoped to the origin the browser reached
 * this server on, and is secure only over https.
 */
function buildCookieParams({
    request,
    jwtParams,
}: Readonly<{
    request: SessionRequest;
    jwtParams: CreateJwtParams;
}>): CookieParams {
    const isHttps = isHttpsRequest(request);
    return {
        hostOrigin: `${isHttps ? 'https' : 'http'}://${request.headers.host || 'localhost'}`,
        isDev: !isHttps,
        cookieDuration: sessionDuration,
        jwtParams,
    };
}

function encodeDocServiceSecret(secret: string) {
    /** DocService turns its secret strings into HMAC keys as UTF-8 bytes. */
    return new TextEncoder().encode(secret);
}

/**
 * Logs in the users saved in `dataDir` with a session cookie, and signs and checks the HS256 JWTs
 * DocService exchanges with this server.
 */
export async function createAuthClient({
    secrets,
    dataDir,
}: Readonly<{
    secrets: Secrets;
    dataDir: string;
}>) {
    const jwtParams: CreateJwtParams = {
        issuer: 'office-vir',
        audience: 'office-vir',
        jwtDuration: sessionDuration,
        jwtKeys: await parseJwtKeys(secrets.sessionKeys),
    };
    const loginLimiter = createLoginLimiter();

    return {
        /**
         * The `set-cookie` headers that start a session for `userName`, or `undefined` when
         * `password` isn't theirs. Once too many logins fail for the name or from the address,
         * every login is refused the same way until the limit resets, so a guesser can't tell a
         * limited login from a wrong password.
         */
        async logIn({
            request,
            userName,
            password,
        }: Readonly<{
            request: SessionRequest;
            userName: string;
            password: string;
        }>) {
            const address = request.socket.remoteAddress || '';
            if (
                loginLimiter.isLimitedAfterAttempt({
                    userName,
                    address,
                })
            ) {
                return undefined;
            } else if (
                await isUserPassword({
                    dataDir,
                    userName,
                    password,
                })
            ) {
                loginLimiter.recordSuccess(userName);
                return await generateSuccessfulLoginHeaders(
                    userName,
                    buildCookieParams({
                        request,
                        jwtParams,
                    }),
                );
            } else {
                loginLimiter.recordFailure(address);
                return undefined;
            }
        },
        generateLogoutHeaders(request: SessionRequest) {
            return generateLogoutHeaders(
                buildCookieParams({
                    request,
                    jwtParams,
                }),
            );
        },
        /**
         * The logged in user, from the session cookie alone. Browsers send the cookie only on
         * same-site requests (it is `SameSite=Strict`), which stands in for a CSRF token: page
         * loads and the editors' own requests can't add one. `undefined` once the user is removed,
         * or their password or role changes, even while their cookie is unexpired.
         */
        async findSessionUser(request: SessionRequest) {
            // eslint-disable-next-line @typescript-eslint/no-deprecated -- its replacement requires a CSRF header, which the editors' requests can't carry.
            const session = await insecureExtractUserIdFromCookieAlone<string>({
                headers: request.headers,
                jwtParams,
                cookieName: AuthCookie.Auth,
                isDev: !isHttpsRequest(request),
            });
            return session && check.isString(session.userId)
                ? await findSessionUser({
                      dataDir,
                      userName: session.userId,
                      /** Auth-vir stamps every session it starts, so a missing start is never valid. */
                      sessionStartedAt: session.sessionStartedAt ?? 0,
                  })
                : undefined;
        },
        /**
         * The `cookie` header that carries `request`'s session on this server's own requests to
         * itself, which are plain http even when the browser reached it over https. The session
         * cookie's name depends on which of those it arrived on.
         */
        buildInternalCookie(request: SessionRequest) {
            const session = readCookieValue({
                rawCookie: request.headers.cookie || '',
                resolvedCookieName: resolveCookieName({
                    cookieName: AuthCookie.Auth,
                    isDev: !isHttpsRequest(request),
                }),
            });
            return session
                ? `${resolveCookieName({
                      cookieName: AuthCookie.Auth,
                      isDev: true,
                  })}=${session}`
                : '';
        },
        /**
         * The token DocService requires on what a browser hands it: the config that opens the
         * editor, and the images to insert. It says when it was issued, since DocService refuses a
         * config from before its user's password or role last changed.
         */
        async signBrowserToken(claims: Readonly<Record<string, unknown>>) {
            return await new SignJWT({
                ...claims,
            })
                .setProtectedHeader({
                    alg: 'HS256',
                })
                .setIssuedAt()
                .sign(encodeDocServiceSecret(secrets.docService[DocServiceSecret.Inbox]));
        },
        /**
         * The `payload` claim of the bearer token DocService puts on its requests to load and save
         * documents. `undefined` when the token is missing, expired, or not signed by DocService.
         */
        async findDocServicePayload(
            request: Readonly<SelectFrom<IncomingMessage, {headers: true}>>,
        ) {
            const token = request.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
            if (!token) {
                return undefined;
            }
            try {
                const {payload} = await jwtVerify(
                    token,
                    encodeDocServiceSecret(secrets.docService[DocServiceSecret.Outbox]),
                    {
                        algorithms: [
                            'HS256',
                        ],
                        requiredClaims: [
                            'exp',
                        ],
                    },
                );
                return payload.payload;
            } catch {
                return undefined;
            }
        },
    };
}

export type AuthClient = Awaited<ReturnType<typeof createAuthClient>>;
