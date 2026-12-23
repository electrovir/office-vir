import {extractErrorMessage, HttpMethod} from '@augment-vir/common';
import {convertDuration} from 'date-vir';
import {css, defineElement, html, listen, nothing} from 'element-vir';
import {ViraButton, ViraColorVariant} from 'vira';
import {AppRoute} from '../server/app-route.js';
import {UpdateStage, updateStages, type UpdateStatus} from '../updates-api.js';
import {formatTime} from './format-time.js';
import {buildRoute, fetchUpdateStatus, sendRequest} from './library-client.js';
import {definitionListStyles, errorStyles} from './office-styles.js';

/** What the page says at each stage, where `version` is the newest published one. */
const stageDescriptions: Readonly<Record<UpdateStage, (version: string) => string>> = {
    [UpdateStage.Checking]() {
        return 'Checking for updates.';
    },
    [UpdateStage.Downloading](version) {
        return `Found ${version}. Downloading it.`;
    },
    [UpdateStage.UpToDate]() {
        return 'No update found. This is the newest version.';
    },
    [UpdateStage.Ready](version) {
        return `Downloaded ${version}. It starts once no document is open.`;
    },
    [UpdateStage.Rejected](version) {
        return `Found ${version}, but it failed to start, so it is skipped.`;
    },
    [UpdateStage.Failed]() {
        return 'The last update check or download failed.';
    },
};

/** Shows what the launcher is doing about updates, and lets an admin check for one right away. */
export const OfficeVirUpdates = defineElement()({
    tagName: 'office-vir-updates',
    styles: css`
        ${errorStyles}
        ${definitionListStyles}

        :host {
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            gap: 16px;
        }

        h2 {
            margin: 0;
            font-size: 16px;
        }
    `,
    state() {
        return {
            status: undefined satisfies UpdateStatus | undefined as UpdateStatus | undefined,
            isBusy: false,
            /** Why the last status request failed. */
            loadError: '',
            /** Why the server refused to check for updates. */
            checkError: '',
            stopPolling: undefined satisfies (() => void) | undefined as (() => void) | undefined,
        };
    },
    init({state, updateState}) {
        async function refresh() {
            try {
                updateState({
                    status: (await fetchUpdateStatus()).status,
                    loadError: '',
                });
            } catch (error) {
                updateState({
                    loadError: extractErrorMessage(error),
                });
            }
        }
        /** Also shows the checks and downloads that the launcher starts by itself. */
        const intervalId = globalThis.setInterval(
            () => {
                if (!globalThis.document.hidden && !state.isBusy) {
                    void refresh();
                }
            },
            convertDuration(
                {
                    seconds: 2,
                },
                {
                    milliseconds: true,
                },
            ).milliseconds,
        );
        updateState({
            stopPolling() {
                globalThis.clearInterval(intervalId);
            },
        });
        void refresh();
    },
    cleanup({state}) {
        state.stopPolling?.();
    },
    render({state, updateState}) {
        const isCheckDisabled =
            state.isBusy || !state.status || updateStages[state.status.stage].isInProgress;
        const errorMessage = state.checkError || state.loadError || state.status?.errorMessage;

        const statusTemplate = state.status
            ? html`
                  <dl>
                      <dt>Running version</dt>
                      <dd data-test-id="running-version">${state.status.runningVersion}</dd>
                      <dt>Status</dt>
                      <dd role="status" data-test-id="update-status">
                          ${stageDescriptions[state.status.stage](
                              state.status.latestVersion || 'a new version',
                          )}
                      </dd>
                      <dt>Last checked</dt>
                      <dd>
                          ${state.status.checkedAt == undefined
                              ? 'Not yet'
                              : formatTime(state.status.checkedAt)}
                      </dd>
                  </dl>
              `
            : nothing;

        return html`
            <h2>Updates</h2>
            ${statusTemplate}
            ${errorMessage
                ? html`
                      <div class="error" role="alert">${errorMessage}</div>
                  `
                : nothing}
            <${ViraButton.assign({
                text: 'Check for updates',
                color: ViraColorVariant.Info,
                isDisabled: isCheckDisabled,
            })}
                data-test-id="check-for-updates"
                ${listen('click', async () => {
                    if (isCheckDisabled) {
                        return;
                    }
                    updateState({
                        isBusy: true,
                        checkError: '',
                    });
                    try {
                        await sendRequest(buildRoute(AppRoute.CheckForUpdates), {
                            method: HttpMethod.Post,
                        });
                        updateState({
                            status: (await fetchUpdateStatus()).status,
                        });
                    } catch (error) {
                        updateState({
                            checkError: extractErrorMessage(error),
                        });
                    } finally {
                        updateState({
                            isBusy: false,
                        });
                    }
                })}
            ></${ViraButton}>
        `;
    },
});
