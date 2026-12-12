import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {parseArgs} from 'cli-vir';
import {join, resolve} from 'node:path';
import {
    defaultDataDir,
    defaultPort,
    resolveServerArgs,
    serverArgDefinitions,
    toServerArgs,
} from './server-args.js';

function parseServerArgs(args: ReadonlyArray<string>) {
    return resolveServerArgs(
        parseArgs(
            [
                'node',
                import.meta.filename,
                ...args,
            ],
            serverArgDefinitions,
            {
                binName: undefined,
                packageJsonPath: undefined,
                importMeta: import.meta,
            },
        ),
    );
}

function setCertPathEnv(certPath: string | undefined) {
    if (certPath == undefined) {
        delete process.env.HTTPS_CERT_PATH;
    } else {
        process.env.HTTPS_CERT_PATH = certPath;
    }
}

/** Runs `callback` with `HTTPS_CERT_PATH` set to `certPath`, or unset when it is `undefined`. */
function withCertPathEnv(certPath: string | undefined, callback: () => void) {
    const envCertPath = process.env.HTTPS_CERT_PATH;
    setCertPathEnv(certPath);
    try {
        callback();
    } finally {
        setCertPathEnv(envCertPath);
    }
}

describe(toServerArgs.name, () => {
    it('preserves plain HTTP and an ephemeral port when starting a server', () => {
        withCertPathEnv(undefined, () => {
            const options = {
                port: 0,
                dataDir: resolve('data'),
                httpsCertPath: undefined,
            };
            assert.deepEquals(parseServerArgs(toServerArgs(options)), options);
        });
    });

    it('makes args that parse back into the same options', () => {
        const options = {
            port: 8123,
            dataDir: resolve('relative', 'data'),
            httpsCertPath: resolve('certs', 'office.crt'),
        };

        assert.deepEquals(parseServerArgs(toServerArgs(options)), options);
    });
});

describe(resolveServerArgs.name, () => {
    it('defaults missing args and makes the data folder absolute', () => {
        withCertPathEnv(undefined, () => {
            assert.deepEquals(
                [
                    parseServerArgs([]),
                    parseServerArgs([
                        '--data-dir',
                        'data',
                    ]),
                ],
                [
                    {
                        port: defaultPort,
                        dataDir: defaultDataDir,
                        httpsCertPath: undefined,
                    },
                    {
                        port: defaultPort,
                        dataDir: resolve('data'),
                        httpsCertPath: undefined,
                    },
                ],
            );
        });
    });

    it('serves https with the certificate in HTTPS_CERT_PATH when not given one', () => {
        withCertPathEnv(join('certs', 'office.crt'), () => {
            assert.deepEquals(
                [
                    parseServerArgs([]).httpsCertPath,
                    parseServerArgs([
                        '--https-cert',
                        'other.crt',
                    ]).httpsCertPath,
                ],
                [
                    resolve('certs', 'office.crt'),
                    resolve('other.crt'),
                ],
            );
        });
    });

    it('rejects a port that no server can listen on', () => {
        [
            '70000',
            '80.5',
            '-1',
        ].forEach((port) => {
            assert.throws(
                () => {
                    parseServerArgs([
                        `--port=${port}`,
                    ]);
                },
                {
                    matchMessage: '--port must be a whole number',
                },
            );
        });
    });
});
