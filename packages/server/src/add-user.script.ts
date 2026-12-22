/**
 * `office-vir-add-user --name <name>`: adds a user who can log in, or sets a new password for an
 * existing one. The first user is an admin, who can add the others in the browser. Asks for the
 * password in the terminal.
 */

import {log} from '@augment-vir/common';
import {askQuestion} from '@augment-vir/node';
import {parseArgs} from 'cli-vir';
import {mkdir} from 'node:fs/promises';
import {addUserArgDefinitions, resolveDataDir} from 'office-vir';
import {backfillUserRoles, saveUser} from './server/users.js';

try {
    const args = parseArgs(process.argv, addUserArgDefinitions, {
        binName: 'office-vir-add-user',
        packageJsonPath: undefined,
        importMeta: import.meta,
    });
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
    await backfillUserRoles(dataDir);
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
