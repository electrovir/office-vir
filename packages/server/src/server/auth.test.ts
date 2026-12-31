import {assert, assertWrap} from '@augment-vir/assert';
import {omitObjectKeys} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {jwtVerify, SignJWT} from 'jose';
import {mkdtemp, rm} from 'node:fs/promises';
import {Socket} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {TLSSocket} from 'node:tls';
import {UserRole} from '../user-role.js';
import {createAuthClient} from './auth.js';
import {defineEuroOfficeConfig} from './euro-office-config.js';
import {DocServiceSecret, ensureSecrets} from './secrets.js';
import {saveUser} from './users.js';

async function createTestAuth() {
    const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-auth-'));
    const secrets = await ensureSecrets(dataDir);
    await rm(dataDir, {
        recursive: true,
        force: true,
    });
    return {
        serviceSecrets: defineEuroOfficeConfig({
            dataDir,
            secrets,
            port: 8123,
            internalOrigin: 'http://localhost:8123',
        }).services.CoAuthoring.secret,
        authClient: await createAuthClient({
            secrets,
            dataDir,
        }),
    };
}

describe(createAuthClient.name, () => {
    it('reads back the session it starts over http and over https', async () => {
        const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-auth-'));
        try {
            const authClient = await createAuthClient({
                secrets: await ensureSecrets(dataDir),
                dataDir,
            });
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'family-test',
            });

            const users = await Promise.all(
                [
                    new Socket(),
                    new TLSSocket(new Socket()),
                ].map(async (socket) => {
                    const request = {
                        headers: {
                            host: 'localhost',
                        },
                        socket,
                    };
                    const loginHeaders = await authClient.logIn({
                        request,
                        userName: 'alice',
                        password: 'family-test',
                    });
                    socket.destroy();
                    return await authClient.findSessionUser({
                        socket,
                        headers: {
                            ...request.headers,
                            cookie: assertWrap
                                .isDefined(loginHeaders?.['set-cookie'], 'The login failed.')
                                .map((setCookie) => assertWrap.isDefined(setCookie.split(';')[0]))
                                .join('; '),
                        },
                    });
                }),
            );

            assert.deepEquals(users, [
                {
                    userName: 'alice',
                    userRole: UserRole.Admin,
                },
                {
                    userName: 'alice',
                    userRole: UserRole.Admin,
                },
            ]);
        } finally {
            await rm(dataDir, {
                recursive: true,
                force: true,
            });
        }
    });

    it('carries an https session onto its plain http requests to itself', async () => {
        const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-auth-'));
        const tlsSocket = new TLSSocket(new Socket());
        const plainSocket = new Socket();
        try {
            const authClient = await createAuthClient({
                secrets: await ensureSecrets(dataDir),
                dataDir,
            });
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'family-test',
            });
            const loginHeaders = await authClient.logIn({
                request: {
                    headers: {
                        host: 'localhost',
                    },
                    socket: tlsSocket,
                },
                userName: 'alice',
                password: 'family-test',
            });
            const cookie = authClient.buildInternalCookie({
                headers: {
                    host: 'localhost',
                    cookie: assertWrap
                        .isDefined(loginHeaders?.['set-cookie'], 'The login failed.')
                        .map((setCookie) => assertWrap.isDefined(setCookie.split(';')[0]))
                        .join('; '),
                },
                socket: tlsSocket,
            });

            assert.deepEquals(
                [
                    await authClient.findSessionUser({
                        headers: {
                            host: 'localhost',
                            cookie,
                        },
                        socket: plainSocket,
                    }),
                    authClient.buildInternalCookie({
                        headers: {
                            host: 'localhost',
                        },
                        socket: tlsSocket,
                    }),
                ],
                [
                    {
                        userName: 'alice',
                        userRole: UserRole.Admin,
                    },
                    '',
                ],
            );
        } finally {
            tlsSocket.destroy();
            plainSocket.destroy();
            await rm(dataDir, {
                recursive: true,
                force: true,
            });
        }
    });
    it('signs the editor config with the inbox secret DocService checks it with', async () => {
        const {serviceSecrets, authClient} = await createTestAuth();
        const editorConfig = {
            document: {
                key: 'doc',
            },
        };

        const {payload, protectedHeader} = await jwtVerify(
            await authClient.signBrowserToken(editorConfig),
            new TextEncoder().encode(serviceSecrets[DocServiceSecret.Inbox].string),
        );

        assert.isDefined(payload.iat);
        assert.deepEquals(
            {
                payload: omitObjectKeys(payload, ['iat']),
                algorithm: protectedHeader.alg,
            },
            {
                payload: editorConfig,
                algorithm: 'HS256',
            },
        );
    });
    it('reads only unexpired HS256 tokens signed with the outbox secret', async () => {
        const {serviceSecrets, authClient} = await createTestAuth();
        const outboxKey = new TextEncoder().encode(serviceSecrets[DocServiceSecret.Outbox].string);
        const tokens = await Promise.all(
            [
                {
                    algorithm: 'HS256',
                    key: outboxKey,
                    expiration: '5m',
                },
                {
                    algorithm: 'HS256',
                    key: new TextEncoder().encode(serviceSecrets[DocServiceSecret.Inbox].string),
                    expiration: '5m',
                },
                {
                    algorithm: 'HS512',
                    key: outboxKey,
                    expiration: '5m',
                },
                {
                    algorithm: 'HS256',
                    key: outboxKey,
                    expiration: undefined,
                },
                {
                    algorithm: 'HS256',
                    key: outboxKey,
                    expiration: '-1m',
                },
            ].map(async ({algorithm, key, expiration}) => {
                const jwt = new SignJWT({
                    payload: {
                        url: 'http://localhost/file',
                    },
                }).setProtectedHeader({
                    alg: algorithm,
                });
                return await (expiration ? jwt.setExpirationTime(expiration) : jwt).sign(key);
            }),
        );

        const payloads = await Promise.all(
            [
                ...tokens.map((token) => `Bearer ${token}`),
                tokens[0] || '',
            ].map(async (authorization) => {
                return await authClient.findDocServicePayload({
                    headers: {
                        authorization,
                    },
                });
            }),
        );

        assert.deepEquals(payloads, [
            {
                url: 'http://localhost/file',
            },
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
        ]);
    });
});
