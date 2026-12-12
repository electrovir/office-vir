#!/usr/bin/env node
/**
 * `npx --package=office-vir office-vir-add-user --name <name>`: runs the installed release's
 * add-user script, which adds a user who can log in or sets a new password for an existing one.
 */

import {check} from '@augment-vir/assert';
import {log} from '@augment-vir/common';
import {extractRelevantArgs} from 'cli-vir';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readLocalVersionStatus} from 'update-vir';
import {AppScript} from './release-layout.js';
import {getAppScriptPath, getOfficeVirUpdateConfig} from './update-config.js';

try {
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
            ...extractRelevantArgs({
                rawArgs: process.argv,
                binName: 'office-vir-add-user',
                fileName: import.meta.filename,
            }),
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
