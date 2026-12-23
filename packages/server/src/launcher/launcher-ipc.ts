import {type AnyDuration, convertDuration} from 'date-vir';
import {type ChildProcess} from 'node:child_process';
import {once} from 'node:events';
import {defineShape, enumShape} from 'object-shape-tester';

/** What the launcher asks the server it runs, over the server's IPC channel. */
export enum LauncherQuestion {
    HasOpenDocuments = 'has-open-documents',
}

/** What a server asks the launcher that runs it to do, over the same channel. */
export enum LauncherCommand {
    CheckForUpdates = 'check-for-updates',
}

/**
 * What a launcher and the newer version's launcher that replaces it tell each other, over the newer
 * one's IPC channel. The two always come from different releases, so these values must never
 * change.
 */
export enum LauncherHandover {
    /** From the newer launcher, once it has loaded. */
    Ready = 'ready',
    /** From the older launcher, right before it exits. */
    TakeOver = 'take-over',
}

/** The server's answer to {@link LauncherQuestion.HasOpenDocuments}. */
export const openDocumentsAnswerShape = defineShape({
    hasOpenDocuments: false,
});

/**
 * How a server's start ended. The server reports it over IPC as its first message, except
 * {@link ServerStart.Failed}, which the launcher concludes when the server exits or runs out of time
 * without a report.
 */
export enum ServerStart {
    Serving = 'serving',
    /** Something else holds the port, which says nothing about whether this version works. */
    PortInUse = 'port-in-use',
    Failed = 'failed',
}

/** The message a server reports its {@link ServerStart} with. */
export const serverStartShape = defineShape({
    serverStart: enumShape(ServerStart),
});

/**
 * The first message `child` sends, not yet checked against any shape. Resolves with `undefined`
 * when it fails to spawn, exits, or runs out of time first.
 */
export async function waitForFirstMessage({
    child,
    timeout,
}: Readonly<{child: Readonly<ChildProcess>; timeout: Readonly<AnyDuration>}>): Promise<unknown> {
    const signal = AbortSignal.timeout(
        convertDuration(timeout, {
            milliseconds: true,
        }).milliseconds,
    );
    try {
        const [message] = await Promise.race([
            once(child, 'message', {
                signal,
            }),
            once(child, 'exit', {
                signal,
            }).then(() => {
                return [
                    undefined,
                ];
            }),
        ]);
        return message;
    } catch {
        return undefined;
    }
}
