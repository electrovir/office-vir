import {getObjectTypedEntries} from '@augment-vir/common';
import {css, defineElement, html, type HtmlInterpolation, nothing} from 'element-vir';
import {LucideFolderIcon, tooltip, ViraIcon, ViraThemeClient} from 'vira';
import {
    type AccessGrant,
    AppRoute,
    type RouteAccess,
    type SettingsPageRoute,
} from '../server/app-route.js';
import {userRoles} from '../user-role.js';
import {officeStyles} from './office-styles.js';
import {OfficeVirUsers} from './office-vir-users.element.js';

/** Every settings page, by its path. The server refuses a page to a user it isn't shown to. */
export const settingsPages = {
    [AppRoute.Settings]: {
        label: 'Account',
        isShown() {
            return true;
        },
        render({userName, userRole}) {
            return html`
                <dl>
                    <dt>Name</dt>
                    <dd>${userName}</dd>
                    <dt>Role</dt>
                    <dd data-test-id="own-role">
                        ${userRoles[userRole].label}
                        <div class="description">${userRoles[userRole].description}</div>
                    </dd>
                </dl>
                <a href=${AppRoute.About} data-test-id="about">About and licenses</a>
            `;
        },
    },
    [AppRoute.SettingsUsers]: {
        label: 'Users',
        isShown({userRole}) {
            return userRoles[userRole].canManageUsers;
        },
        render({userName}) {
            return html`
                <${OfficeVirUsers.assign({
                    ownUserName: userName,
                })}></${OfficeVirUsers}>
            `;
        },
    },
} as const satisfies Record<
    SettingsPageRoute,
    {
        label: string;
        isShown: (user: Readonly<AccessGrant[RouteAccess.Session]>) => boolean;
        render: (user: Readonly<AccessGrant[RouteAccess.Session]>) => HtmlInterpolation;
    }
>;

/** The user's own account, and for an admin, everyone else's. */
export const OfficeVirSettings = defineElement<
    Readonly<AccessGrant[RouteAccess.Session] & {openPage: keyof typeof settingsPages}>
>()({
    tagName: 'office-vir-settings',
    styles: css`
        ${officeStyles}

        :host {
            display: block;
            box-sizing: border-box;
            min-height: 100vh;
        }

        h1 {
            margin: 0;
            font: inherit;
        }

        .actions {
            padding-left: 10px;

            & a {
                display: flex;
                color: var(--icon-color);
            }
        }

        nav a {
            padding: 2px 10px;
            border-bottom: 3px solid transparent;
            color: inherit;
            text-decoration: none;

            &[aria-current='page'] {
                border-color: var(--accent);
            }
        }

        main {
            margin: 0 10px;
            padding: 24px;
            background-color: var(--panel);
            border-radius: 8px;
            box-shadow: 0 1px 3px rgb(0 0 0 / 16%);

            & > a {
                color: var(--accent);
            }
        }

        dl {
            display: grid;
            grid-template-columns: max-content 1fr;
            gap: 16px 32px;
            margin: 0 0 24px;
        }

        dt,
        .description {
            opacity: 0.7;
        }

        dd {
            margin: 0;
        }
    `,
    state() {
        return {
            themeClient: undefined satisfies ViraThemeClient | undefined as
                | ViraThemeClient
                | undefined,
        };
    },
    init({updateState}) {
        updateState({
            /** Keeps the Vira colors in the system's light or dark mode. */
            themeClient: new ViraThemeClient(),
        });
    },
    cleanup({state}) {
        state.themeClient?.destroy();
    },
    render({inputs}) {
        return html`
            <header class="top">
                <div class="actions">
                    <a href=${AppRoute.List} aria-label="Documents" ${tooltip('Documents')}>
                        <${ViraIcon.assign({
                            icon: LucideFolderIcon,
                        })}></${ViraIcon}>
                    </a>
                </div>
                <h1 class="title">Settings</h1>
                <div class="users">
                    <span class="user" ${tooltip(inputs.userName)}>
                        ${inputs.userName.slice(0, 1).toUpperCase()}
                    </span>
                </div>
            </header>
            <nav aria-label="Settings">
                ${getObjectTypedEntries(settingsPages)
                    .filter(
                        ([
                            ,
                            page,
                        ]) => page.isShown(inputs),
                    )
                    .map(
                        ([
                            route,
                            {label},
                        ]) => {
                            return html`
                                <a
                                    href=${route}
                                    data-test-id="settings-tab"
                                    aria-current=${route === inputs.openPage ? 'page' : nothing}
                                >
                                    ${label}
                                </a>
                            `;
                        },
                    )}
            </nav>
            <main>${settingsPages[inputs.openPage].render(inputs)}</main>
        `;
    },
});
