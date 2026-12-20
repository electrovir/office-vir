#!/usr/bin/env node
/**
 * `npx --package=office-vir office-vir-add-user --name <name>`: runs the installed release's
 * add-user script, which adds a user who can log in or sets a new password for an existing one.
 */

import {check} from '@augment-vir/assert';
import {log} from '@augment-vir/common';
import {parseArgs} from 'cli-vir';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readLocalVersionStatus} from 'update-vir';
import {applyConfigFile, configArgDefinitions} from './config-file.js';
import {AppScript} from './release-layout.js';
import {addUserArgDefinitions} from './server-args.js';
import {getAppScriptPath, getOfficeVirUpdateConfig} from './update-config.js';

try {
    const args = parseArgs(
        process.argv,
        {
            ...addUserArgDefinitions,
            ...configArgDefinitions,
        },
        {
            binName: 'office-vir-add-user',
            packageJsonPath: undefined,
            importMeta: import.meta,
        },
    );
    const {dataDir} = await applyConfigFile(args);
    const activeVersions = await readLocalVersionStatus({
        config: getOfficeVirUpdateConfig(),
    });
    if (!activeVersions) {
        throw new Error('office-vir is not installed yet. Run `npx office-vir` first.');
    }
    const child = spawn(
        process.execPath,
        [
            getAppScriptPath({
                version: activeVersions.active,
                script: AppScript.AddUser,
            }),
            '--name',
            args.name,
            ...(dataDir
                ? [
                      '--data-dir',
                      dataDir,
                  ]
                : []),
        ],
        {
            stdio: 'inherit',
        },
    );
    const [exitCode] = await once(child, 'exit');
    process.exit(check.isNumber(exitCode) ? exitCode : 1);
} catch (error) {
    log.error(error);
    process.exit(1);
}
