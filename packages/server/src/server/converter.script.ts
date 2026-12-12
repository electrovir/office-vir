// cspell:word convertermaster
/**
 * Runs Euro-Office's FileConverter as a child of the office server, which owns the database and the
 * task queue that this process reaches over IPC. See `startConverterProcess`.
 */

import {join} from 'node:path';
import {installModuleShims} from './module-shims.js';
import {serverDir, serverRequire} from './server-require.js';
import {createConverterIpcShims} from './shims/converter-ipc.js';

const {Pool, TaskQueue} = createConverterIpcShims(
    process,
    serverRequire('config').get('FileConverter.converter.maxRedeliveredCount'),
);
installModuleShims({
    Pool,
    TaskQueue,
});

process.once('disconnect', () => {
    process.exit(0);
});

process.chdir(join(serverDir, 'DocService'));
serverRequire(join(serverDir, 'FileConverter', 'sources', 'converter.js')).run();
/** As `convertermaster.js` does, so a new set of generated fonts reaches FileConverter. */
await serverRequire(
    join(serverDir, 'Common', 'sources', 'runtimeConfigManager.js'),
).initRuntimeConfigWatcher(
    serverRequire(join(serverDir, 'Common', 'sources', 'operationContext.js')).global,
);
