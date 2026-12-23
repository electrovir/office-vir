import {HttpStatus} from '@augment-vir/common';
import {checkValidShape} from 'object-shape-tester';
import {LauncherCommand} from '../launcher/launcher-ipc.js';
import {UpdateStage, updateStages, type UpdateStatus, updateStatusShape} from '../updates-api.js';
import {RequestError} from './app-route.js';

/** The server's side of the launcher's updates. `sendCommand` sends to the launcher over IPC. */
export function createUpdateClient(sendCommand: (command: LauncherCommand) => void) {
    const updateState: {status: UpdateStatus | undefined} = {
        status: undefined,
    };

    return {
        /** Takes every IPC message from the launcher, and ignores those about anything else. */
        handleMessage(message: unknown) {
            if (checkValidShape(message, updateStatusShape)) {
                updateState.status = message;
            }
        },
        /** `undefined` until the launcher first reports a status. */
        findStatus() {
            return updateState.status;
        },
        /** Returns before the check ends. `findStatus` follows its progress. */
        checkForUpdates() {
            if (!updateState.status) {
                throw new RequestError({
                    status: HttpStatus.Conflict,
                    message: 'The launcher that installs updates is not running.',
                });
            } else if (updateStages[updateState.status.stage].isInProgress) {
                return;
            }
            sendCommand(LauncherCommand.CheckForUpdates);
            /**
             * Set before the launcher answers, so the next status request isn't told the old
             * result.
             */
            updateState.status = {
                ...updateState.status,
                stage: UpdateStage.Checking,
                errorMessage: undefined,
            };
        },
    };
}

export type UpdateClient = ReturnType<typeof createUpdateClient>;
