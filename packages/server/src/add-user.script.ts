/**
 * `office-vir-add-user --name <name>`: adds a user who can log in, or sets a new password for an
 * existing one. Asks for the password in the terminal.
 */

import {log} from '@augment-vir/common';
import {askQuestion} from '@augment-vir/node';
import {FlagRequirement, parseArgs} from 'cli-vir';
import {mkdir} from 'node:fs/promises';
import {resolveDataDir, serverArgDefinitions} from 'office-vir';
import {saveUser} from './server/users.js';

try {
    const args = parseArgs(
        process.argv,
        {
            name: {
                flag: {
                    valueRequirement: FlagRequirement.Required,
                },
                type: 'string',
                required: true,
                description: 'The name the user logs in with.',
            },
            dataDir: serverArgDefinitions.dataDir,
        },
        {
            binName: 'office-vir-add-user',
            packageJsonPath: undefined,
            importMeta: import.meta,
        },
    );
    const dataDir = resolveDataDir(args.dataDir);
    const password = await askQuestion(`Password for ${args.name}: `, {
        hideUserInput: true,
    });
    if (!password) {
        throw new Error('The password cannot be empty.');
    }
    await mkdir(dataDir, {
        recursive: true,
        mode: 0o700,
    });
    await saveUser({
        dataDir,
        userName: args.name,
        password,
    });
    log.success(`${args.name} can now log in.`);
    process.exit(0);
} catch (error) {
    log.error(error);
    process.exit(1);
}
