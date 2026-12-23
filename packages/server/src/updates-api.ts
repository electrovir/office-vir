import {defineShape, enumShape, optionalShape} from 'object-shape-tester';

/** What the launcher is doing about updates, or how its last check ended. */
export enum UpdateStage {
    Checking = 'checking',
    Downloading = 'downloading',
    UpToDate = 'up-to-date',
    /** The newest version is installed, and starts once no document is open. */
    Ready = 'ready',
    /** The newest version failed to start, so it isn't tried again. */
    Rejected = 'rejected',
    /** The check or the download failed. */
    Failed = 'failed',
}

export const updateStages: Readonly<Record<UpdateStage, {isInProgress: boolean}>> = {
    [UpdateStage.Checking]: {
        isInProgress: true,
    },
    [UpdateStage.Downloading]: {
        isInProgress: true,
    },
    [UpdateStage.UpToDate]: {
        isInProgress: false,
    },
    [UpdateStage.Ready]: {
        isInProgress: false,
    },
    [UpdateStage.Rejected]: {
        isInProgress: false,
    },
    [UpdateStage.Failed]: {
        isInProgress: false,
    },
};

/**
 * What the launcher sends its server over IPC whenever any of it changes. The two can come from
 * different releases, so never rename or remove a field or an {@link UpdateStage}, and make new
 * fields optional. A server ignores a status whose stage it doesn't know.
 */
export const updateStatusShape = defineShape({
    /** The version of the server that is running. */
    runningVersion: '',
    stage: enumShape(UpdateStage),
    /** The newest published version, once a check has found it. */
    latestVersion: optionalShape('', {
        alsoUndefined: true,
    }),
    /** When the last check ended, in milliseconds since the Unix epoch. */
    checkedAt: optionalShape(0, {
        alsoUndefined: true,
    }),
    /** Why the last check or download failed, when it did. */
    errorMessage: optionalShape('', {
        alsoUndefined: true,
    }),
});

export type UpdateStatus = typeof updateStatusShape.runtimeType;

/** What `AppRoute.UpdateStatus` answers. */
export const updateStatusAnswerShape = defineShape({
    /** `undefined` when no launcher runs the server, or one too old to report updates. */
    status: optionalShape(updateStatusShape, {
        alsoUndefined: true,
    }),
});
