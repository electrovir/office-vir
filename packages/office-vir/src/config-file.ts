import {type PartialWithUndefined} from '@augment-vir/common';
import {officeVirConfigShape} from '@office-vir/config';
import {type ArgDefinitions, FlagRequirement, type ParsedArgs} from 'cli-vir';
import {loadConfig} from 'config-vir';
import {dirname, resolve} from 'node:path';
import {assertValidShape} from 'object-shape-tester';
import {type serverArgDefinitions} from './server-args.js';

/**
 * The `cli-vir` arg that names a config file. Only the commands a person runs take it: they hand
 * the installed release's scripts the settings they read from the file.
 *
 * @category Internal
 */
export const configArgDefinitions = {
    config: {
        flag: {
            valueRequirement: FlagRequirement.Required,
        },
        type: 'string',
        description:
            'A JSON, YAML, TOML, JavaScript, or TypeScript file that sets any of the other options by their camelCase names (port, dataDir, httpsCert). JavaScript and TypeScript files default export the settings. Flags override the file, and paths inside it are relative to it.',
    },
} as const satisfies ArgDefinitions;

/**
 * Fills in the args that were not given as flags from the `--config` file, when there is one. An
 * arg the command does not take counts as not given.
 *
 * The return type is annotated because the `false` fallbacks otherwise widen to `boolean`.
 *
 * @category Internal
 * @throws When the config file cannot be loaded or holds anything but the known settings.
 */
export async function applyConfigFile({
    config: configPath,
    port = false,
    dataDir = false,
    httpsCert = false,
}: Readonly<
    ParsedArgs<typeof configArgDefinitions> &
        PartialWithUndefined<ParsedArgs<typeof serverArgDefinitions>>
>): Promise<ParsedArgs<typeof serverArgDefinitions>> {
    if (!configPath) {
        return {
            port,
            dataDir,
            httpsCert,
        };
    }
    const config = await loadConfig({
        configPath: resolve(configPath),
        configShape: officeVirConfigShape,
    });
    /** `loadConfig` accepts keys the shape does not list, which would hide a misspelled setting. */
    assertValidShape(config, officeVirConfigShape, {
        preventExtraKeys: true,
    });
    const configDir = dirname(resolve(configPath));

    return {
        port: port === false ? (config.port ?? false) : port,
        dataDir: dataDir || (config.dataDir ? resolve(configDir, config.dataDir) : false),
        httpsCert: httpsCert || (config.httpsCert ? resolve(configDir, config.httpsCert) : false),
    };
}
