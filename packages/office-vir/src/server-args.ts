import {type ArgDefinitions, FlagRequirement, type ParsedArgs} from 'cli-vir';
import {type AnyDuration} from 'date-vir';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';

/**
 * Where the server keeps documents and its state when not given `--data-dir`.
 *
 * @category Internal
 */
export const defaultDataDir = join(homedir(), '.office-vir');

/**
 * The port the server serves on when not given `--port`.
 *
 * @category Internal
 */
export const defaultPort = 8000;

/**
 * The shared output of the launcher and its server inside the data folder.
 *
 * @category Internal
 */
export const launcherLogFileName = 'launcher.log';

/**
 * How long a server may take to start serving. Each start generates every font's thumbnails.
 *
 * @category Internal
 */
export const serverStartTimeout = {
    minutes: 5,
} as const satisfies AnyDuration;

/**
 * The `cli-vir` args that `office-vir`, its launcher, and its server all take.
 *
 * @category Internal
 */
export const serverArgDefinitions = {
    port: {
        flag: {
            valueRequirement: FlagRequirement.Required,
        },
        type: 'number',
        description: `The port to serve on. Defaults to ${defaultPort}.`,
    },
    dataDir: {
        flag: {
            valueRequirement: FlagRequirement.Required,
        },
        type: 'string',
        description: `The folder that holds documents and server state. Defaults to ${defaultDataDir}.`,
    },
    httpsCert: {
        flag: {
            valueRequirement: FlagRequirement.Required,
        },
        type: 'string',
        description:
            'The certificate to serve https with, its key beside it with a `.key` extension. Defaults to $HTTPS_CERT_PATH. Without one, office-vir serves only http.',
    },
} as const satisfies ArgDefinitions;

/**
 * The `cli-vir` args that adding a user takes.
 *
 * @category Internal
 */
export const addUserArgDefinitions = {
    name: {
        flag: {
            valueRequirement: FlagRequirement.Required,
        },
        type: 'string',
        required: true,
        description: 'The name the user logs in with.',
    },
    dataDir: serverArgDefinitions.dataDir,
} as const satisfies ArgDefinitions;

/**
 * The absolute data folder for a `--data-dir` arg, absolute since the server changes its working
 * directory.
 *
 * @category Internal
 */
export function resolveDataDir(dataDir: string | false) {
    return resolve(dataDir || defaultDataDir);
}

/**
 * Fills in the defaults of {@link serverArgDefinitions} args that `parseArgs` returned.
 *
 * @category Internal
 * @throws When the port is not one a server can listen on.
 */
export function resolveServerArgs({
    port,
    dataDir,
    httpsCert,
}: Readonly<ParsedArgs<typeof serverArgDefinitions>>) {
    const httpsCertPath = httpsCert || process.env.HTTPS_CERT_PATH;
    const resolvedPort = port === false ? defaultPort : port;
    if (!Number.isInteger(resolvedPort) || resolvedPort < 0 || resolvedPort > 65_535) {
        throw new Error(`--port must be a whole number from 0 to 65535, but got ${resolvedPort}.`);
    }
    return {
        port: resolvedPort,
        dataDir: resolveDataDir(dataDir),
        httpsCertPath: httpsCertPath ? resolve(httpsCertPath) : undefined,
    };
}

/**
 * The server's settings, with defaults filled in.
 *
 * @category Internal
 */
export type ServerOptions = ReturnType<typeof resolveServerArgs>;

/**
 * The command line args that hand `options` to a script taking {@link serverArgDefinitions}.
 *
 * @category Internal
 */
export function toServerArgs({port, dataDir, httpsCertPath}: Readonly<ServerOptions>) {
    return [
        '--port',
        `${port}`,
        '--data-dir',
        dataDir,
        ...(httpsCertPath
            ? [
                  '--https-cert',
                  httpsCertPath,
              ]
            : []),
    ];
}
