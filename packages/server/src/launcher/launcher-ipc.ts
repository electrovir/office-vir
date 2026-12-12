import {defineShape, enumShape} from 'object-shape-tester';

/** What the launcher asks the server it runs, over the server's IPC channel. */
export enum LauncherQuestion {
    HasOpenDocuments = 'has-open-documents',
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
