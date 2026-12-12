#!/usr/bin/env node
/**
 * Starts the office server. It runs until stopped, so it has no exit on success.
 *
 * Run `npm run fetch-vendor` once first, to download Euro-Office.
 */

import {log} from '@augment-vir/common';
import {parseArgs} from 'cli-vir';
import {resolveServerArgs, serverArgDefinitions} from 'office-vir';
import {startServer} from './server/start-server.js';

try {
    await startServer(
        resolveServerArgs(
            parseArgs(process.argv, serverArgDefinitions, {
                binName: undefined,
                packageJsonPath: undefined,
                importMeta: import.meta,
            }),
        ),
    );
} catch (error) {
    log.error(error);
    process.exit(1);
}
