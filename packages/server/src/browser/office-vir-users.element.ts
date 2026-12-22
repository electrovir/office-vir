import {check} from '@augment-vir/assert';
import {extractErrorMessage, getObjectTypedEntries} from '@augment-vir/common';
import {css, defineElement, html, type HtmlInterpolation, listen, nothing} from 'element-vir';
import {
    tooltip,
    ViraButton,
    ViraColorVariant,
    ViraDropdown,
    ViraEmphasis,
    ViraForm,
    type ViraFormField,
    ViraFormFieldType,
    ViraModal,
} from 'vira';
import {AppRoute} from '../server/app-route.js';
import {hasUserManager, missingAdminMessage, UserRole, userRoles} from '../user-role.js';
import {type addUserRequestShape, type usersListShape} from '../users-api.js';
import {fetchUsers, postJson} from './library-client.js';
import {dialogStyles, errorStyles} from './office-styles.js';

type Users = typeof usersListShape.runtimeType;

const roleOptions = getObjectTypedEntries(userRoles).map(
    ([
        role,
        {label},
    ]) => {
        return {
            value: role,
            label,
        };
    },
);

const emptyNewUser: Readonly<typeof addUserRequestShape.runtimeType> = {
    userName: '',
    password: '',
    userRole: UserRole.Normal,
};

enum UserDialogType {
    ResetPassword = 'reset-password',
    Remove = 'remove',
}

type UserDialog = {
    type: UserDialogType;
    /** The user the dialog acts on. */
    userName: string;
    /** The new password typed so far, in a dialog that asks for one. */
    password: string;
};

const userDialogs: Readonly<
    Record<
        UserDialogType,
        {
            /** Names the dialog, the button that opens it, and the one that submits it. */
            label: string;
            description: string;
            color: ViraColorVariant;
            needsPassword: boolean;
            submit: (dialog: Readonly<UserDialog>) => Promise<void>;
        }
    >
> = {
    [UserDialogType.ResetPassword]: {
        label: 'Reset password',
        description: 'This logs them out everywhere.',
        color: ViraColorVariant.Info,
        needsPassword: true,
        async submit({userName, password}) {
            await postJson(AppRoute.SetUserPassword, {
                userName,
                password,
            });
        },
    },
    [UserDialogType.Remove]: {
        label: 'Remove',
        description: 'They can no longer log in. Their files stay.',
        color: ViraColorVariant.Danger,
        needsPassword: false,
        async submit({userName}) {
            await postJson(AppRoute.RemoveUser, {
                userName,
            });
        },
    },
};

/** Where an admin adds and removes users, and changes their roles and passwords. */
export const OfficeVirUsers = defineElement<{
    /** The admin using this page. */
    ownUserName: string;
}>()({
    tagName: 'office-vir-users',
    styles: css`
        ${dialogStyles}
        ${errorStyles}

        :host {
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            gap: 32px;
        }

        section {
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            gap: 16px;
        }

        h2 {
            margin: 0;
            font-size: 16px;
        }

        p {
            margin: 0;
            opacity: 0.7;
        }

        table {
            border-collapse: collapse;
        }

        th,
        td {
            padding: 6px 32px 6px 0;
            text-align: left;
        }

        .row-actions {
            display: flex;
            gap: 8px;
        }

        section > ${ViraForm} {
            width: 320px;
            max-width: 100%;
        }
    `,
    state() {
        return {
            users: undefined satisfies Users | undefined as Users | undefined,
            newUser: emptyNewUser,
            dialog: undefined satisfies UserDialog | undefined as UserDialog | undefined,
            isBusy: false,
            error: '',
        };
    },
    init({updateState}) {
        async function loadUsers() {
            try {
                updateState({
                    users: await fetchUsers(),
                });
            } catch (error) {
                updateState({
                    error: extractErrorMessage(error),
                });
            }
        }
        void loadUsers();
    },
    render({inputs, state, updateState}) {
        /** Runs `action`, which changes the user named `userName`. */
        async function runAction(userName: string, action: () => Promise<void>) {
            updateState({
                isBusy: true,
                error: '',
            });
            try {
                await action();
                if (userName === inputs.ownUserName) {
                    /** The change ended this session. */
                    globalThis.location.assign(AppRoute.Settings);
                    return;
                }
                updateState({
                    users: await fetchUsers(),
                    dialog: undefined,
                });
            } catch (error) {
                updateState({
                    error: extractErrorMessage(error),
                });
            } finally {
                updateState({
                    isBusy: false,
                });
            }
        }

        function isSubmitDisabled(dialog: Readonly<UserDialog>) {
            return state.isBusy || (userDialogs[dialog.type].needsPassword && !dialog.password);
        }

        function closeDialog() {
            updateState({
                dialog: undefined,
                error: '',
            });
        }

        function renderDialogButton({
            type,
            userName,
            isDisabled,
        }: Readonly<{type: UserDialogType; userName: string; isDisabled: boolean}>) {
            return html`
                <${ViraButton.assign({
                    text: userDialogs[type].label,
                    color: userDialogs[type].color,
                    buttonEmphasis: ViraEmphasis.Subtle,
                    isDisabled,
                })}
                    data-test-id=${type}
                    ${listen('click', () => {
                        if (isDisabled) {
                            return;
                        }
                        updateState({
                            dialog: {
                                type,
                                userName,
                                password: '',
                            },
                            error: '',
                        });
                    })}
                ></${ViraButton}>
            `;
        }

        const errorTemplate: HtmlInterpolation = state.error
            ? html`
                  <div class="error" role="alert">${state.error}</div>
              `
            : nothing;

        function renderDialog(dialog: Readonly<UserDialog>) {
            const {label, description, color, needsPassword, submit} = userDialogs[dialog.type];
            return html`
                <${ViraModal.assign({
                    open: true,
                    modalTitle: `${label}: ${dialog.userName}`,
                })}
                    ${listen(ViraModal.events.modalClose, closeDialog)}
                >
                    <div class="dialog-body">
                        <p>${description}</p>
                        ${needsPassword
                            ? html`
                                  <${ViraForm.assign({
                                      isDisabled: state.isBusy,
                                      fields: {
                                          password: {
                                              type: ViraFormFieldType.NewPassword,
                                              label: 'New password',
                                              value: dialog.password,
                                              isRequired: true,
                                              testId: 'reset-password-input',
                                          },
                                      },
                                  })}
                                      ${listen(ViraForm.events.valueChange, ({detail}) => {
                                          updateState({
                                              dialog: {
                                                  ...dialog,
                                                  password: check.isString(detail.value)
                                                      ? detail.value
                                                      : '',
                                              },
                                          });
                                      })}
                                  ></${ViraForm}>
                              `
                            : nothing}
                        ${errorTemplate}
                        <div class="dialog-buttons">
                            <${ViraButton.assign({
                                text: 'Cancel',
                                buttonEmphasis: ViraEmphasis.Subtle,
                            })}
                                ${listen('click', closeDialog)}
                            ></${ViraButton}>
                            <${ViraButton.assign({
                                text: label,
                                color,
                                isDisabled: isSubmitDisabled(dialog),
                            })}
                                data-test-id="user-dialog-submit"
                                ${listen('click', async () => {
                                    if (isSubmitDisabled(dialog)) {
                                        return;
                                    }
                                    await runAction(dialog.userName, () => submit(dialog));
                                })}
                            ></${ViraButton}>
                        </div>
                    </div>
                </${ViraModal}>
            `;
        }

        const isAddDisabled =
            state.isBusy || !state.newUser.userName.trim() || !state.newUser.password;

        return html`
            ${state.dialog ? renderDialog(state.dialog) : errorTemplate}
            <section>
                <h2>Users</h2>
                <table>
                    <thead>
                        <tr>
                            <th>Name</th>
                            <th>Role</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody>
                        ${state.users?.map(({userName, userRole}) => {
                            const isOnlyManager = !hasUserManager(
                                (state.users || [])
                                    .filter((user) => user.userName !== userName)
                                    .map((user) => user.userRole),
                            );
                            return html`
                                <tr data-test-id="user-row">
                                    <td>${userName}</td>
                                    <td ${isOnlyManager ? tooltip(missingAdminMessage) : nothing}>
                                        <${ViraDropdown.assign({
                                            options: roleOptions,
                                            selected: [
                                                userRole,
                                            ],
                                            isDisabled: state.isBusy || isOnlyManager,
                                        })}
                                            ${listen(
                                                ViraDropdown.events.selectedValuesChange,
                                                async ({detail: [newRole]}) => {
                                                    if (
                                                        !check.isEnumValue(newRole, UserRole) ||
                                                        newRole === userRole
                                                    ) {
                                                        return;
                                                    }
                                                    await runAction(userName, async () => {
                                                        await postJson(AppRoute.SetUserRole, {
                                                            userName,
                                                            userRole: newRole,
                                                        });
                                                    });
                                                },
                                            )}
                                        ></${ViraDropdown}>
                                    </td>
                                    <td>
                                        <div class="row-actions">
                                            ${renderDialogButton({
                                                type: UserDialogType.ResetPassword,
                                                userName,
                                                isDisabled: state.isBusy,
                                            })}
                                            <span
                                                ${isOnlyManager
                                                    ? tooltip(missingAdminMessage)
                                                    : nothing}
                                            >
                                                ${renderDialogButton({
                                                    type: UserDialogType.Remove,
                                                    userName,
                                                    isDisabled: state.isBusy || isOnlyManager,
                                                })}
                                            </span>
                                        </div>
                                    </td>
                                </tr>
                            `;
                        })}
                    </tbody>
                </table>
                <p>Changing a user's role logs them out.</p>
            </section>
            <section>
                <h2>Add a user</h2>
                <${ViraForm.assign({
                    isDisabled: state.isBusy,
                    fields: {
                        userName: {
                            type: ViraFormFieldType.Text,
                            label: 'Name',
                            value: state.newUser.userName,
                            isRequired: true,
                            testId: 'new-user-name',
                        },
                        password: {
                            type: ViraFormFieldType.NewPassword,
                            label: 'Password',
                            value: state.newUser.password,
                            isRequired: true,
                            testId: 'new-user-password',
                        },
                        userRole: {
                            type: ViraFormFieldType.Select,
                            label: 'Role',
                            value: state.newUser.userRole,
                            options: roleOptions,
                            isRequired: true,
                        },
                    } satisfies Record<keyof typeof addUserRequestShape.runtimeType, ViraFormField>,
                })}
                    ${listen(ViraForm.events.valueChange, ({detail: {key, value}}) => {
                        updateState({
                            newUser: {
                                ...state.newUser,
                                [key]: value || '',
                            },
                        });
                    })}
                ></${ViraForm}>
                <p>${userRoles[state.newUser.userRole].description}</p>
                <${ViraButton.assign({
                    text: 'Add user',
                    color: ViraColorVariant.Info,
                    isDisabled: isAddDisabled,
                })}
                    data-test-id="add-user"
                    ${listen('click', async () => {
                        if (isAddDisabled) {
                            return;
                        }
                        await runAction(state.newUser.userName.trim(), async () => {
                            await postJson(AppRoute.AddUser, {
                                ...state.newUser,
                                userName: state.newUser.userName.trim(),
                            });
                            updateState({
                                newUser: emptyNewUser,
                            });
                        });
                    })}
                ></${ViraButton}>
            </section>
        `;
    },
});
