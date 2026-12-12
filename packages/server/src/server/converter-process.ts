import {replaceExtension, wait} from '@augment-vir/common';
import {fork} from 'node:child_process';
import {extname, join} from 'node:path';
import {AppScript} from 'office-vir';
import {serveConverterChannel} from './shims/converter-ipc.js';

/**
 * Runs FileConverter in its own process and starts it again whenever it exits. FileConverter exits
 * itself when a conversion times out, which must not take DocService down with it. It exits on its
 * own when this process goes away.
 */
export function startConverterProcess() {
    /** Run from source and from the release bundle, which keeps each script's name. */
    const child = fork(
        join(
            import.meta.dirname,
            replaceExtension({
                path: AppScript.Converter,
                newExtension: extname(import.meta.filename),
            }),
        ),
        {
            execArgv: process.execArgv,
            serialization: 'advanced',
        },
    );
    const stopServing = serveConverterChannel(child);
    /**
     * Sending to a child that just exited emits `error` here, which would crash this process with
     * no listener. The `exit` handler below requeues the task that wasn't sent.
     */
    child.on('error', () => {});

    child.once('exit', async () => {
        await stopServing();
        await wait({
            seconds: 1,
        });
        startConverterProcess();
    });
}
