import {getObjectTypedEntries} from '@augment-vir/common';
import {css, defineElement, html, type HtmlInterpolation, nothing} from 'element-vir';
import {LucideFolderIcon, tooltip, ViraIcon} from 'vira';
import {
    type AccessGrant,
    AppRoute,
    RouteAccess,
    settingsPageAccess,
    type SettingsPageRoute,
} from '../server/app-route.js';
import {type UserRole, userRoles} from '../user-role.js';
import {definitionListStyles, officeStyles} from './office-styles.js';
import {OfficeVirUpdates} from './office-vir-updates.element.js';
import {OfficeVirUserMenu} from './office-vir-user-menu.element.js';
import {OfficeVirUsers} from './office-vir-users.element.js';

const pageAccessChecks: Readonly<
    Record<(typeof settingsPageAccess)[SettingsPageRoute], (userRole: UserRole) => boolean>
> = {
    [RouteAccess.Session]() {
        return true;
    },
    [RouteAccess.Admin](userRole) {
        return userRoles[userRole].canManageUsers;
    },
};

/** Whether the server lets a user with `userRole` open `page`. */
export function canOpenSettingsPage(page: SettingsPageRoute, userRole: UserRole) {
    return pageAccessChecks[settingsPageAccess[page]](userRole);
}

/** Every settings page, by its path. */
export const settingsPages = {
    [AppRoute.Settings]: {
        label: 'Account',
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
    [AppRoute.SettingsGeneral]: {
        label: 'Settings',
        render() {
            return html`
                <${OfficeVirUpdates}></${OfficeVirUpdates}>
            `;
        },
    },
    [AppRoute.SettingsUsers]: {
        label: 'Users',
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
        render: (user: Readonly<AccessGrant[RouteAccess.Session]>) => HtmlInterpolation;
    }
>;

/** The user's own account, and for an admin, the server's settings and everyone else's accounts. */
export const OfficeVirSettings = defineElement<
    Readonly<AccessGrant[RouteAccess.Session] & {openPage: keyof typeof settingsPages}>
>()({
    tagName: 'office-vir-settings',
    styles: css`
        ${officeStyles}
        ${definitionListStyles}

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
            margin-bottom: 24px;
        }

        .description {
            opacity: 0.7;
        }
    `,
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
                    <${OfficeVirUserMenu.assign({
                        userName: inputs.userName,
                    })}></${OfficeVirUserMenu}>
                </div>
            </header>
            <nav aria-label="Settings">
                ${getObjectTypedEntries(settingsPages)
                    .filter(([route]) => canOpenSettingsPage(route, inputs.userRole))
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
