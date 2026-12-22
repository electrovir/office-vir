import {HttpStatus, type SelectFrom} from '@augment-vir/common';
import {postRequestShapes} from '../post-request-shapes.js';
import {type usersListShape} from '../users-api.js';
import {
    type AccessGrant,
    AppRoute,
    RouteAccess,
    type RouteContext,
    type RouteDefinition,
    type SettingsPageRoute,
} from './app-route.js';
import {appPageStyle, escapeHtml, sendHtml} from './html.js';
import {readJsonRequest, sendJson} from './route-helpers.js';
import {addUser, listUsers, removeUser, setUserPassword, setUserRole} from './users.js';

/** The script picks which of its pages to show from the path. */
function sendSettingsPage({
    response,
    userName,
    userRole,
}: Readonly<SelectFrom<RouteContext, {response: true}> & AccessGrant[RouteAccess.Session]>) {
    sendHtml(response, {
        title: 'Settings',
        head: [
            appPageStyle,
            `<script type="module" src="${AppRoute.SettingsScript}"></script>`,
        ].join(''),
        body: `<div id="settings" data-user="${escapeHtml(userName)}" data-role="${escapeHtml(userRole)}"></div>`,
    });
}

const settingsPageRoutes = {
    [AppRoute.Settings]: {
        access: RouteAccess.Session,
        handle: sendSettingsPage,
    },
    [AppRoute.SettingsUsers]: {
        access: RouteAccess.Admin,
        handle: sendSettingsPage,
    },
} as const satisfies Record<SettingsPageRoute, RouteDefinition>;

/** Every user's own settings, and the pages and routes that admins manage users with. */
export const settingsRoutes = {
    ...settingsPageRoutes,
    [AppRoute.Users]: {
        access: RouteAccess.Admin,
        async handle({response, dataDir}) {
            sendJson(
                response,
                (await listUsers(dataDir)) satisfies typeof usersListShape.runtimeType,
            );
        },
    },
    [AppRoute.AddUser]: {
        access: RouteAccess.Admin,
        async handle({request, response, dataDir, fileRecords}) {
            await addUser({
                ...(await readJsonRequest({
                    request,
                    shape: postRequestShapes[AppRoute.AddUser],
                })),
                dataDir,
                fileRecords,
            });
            response.writeHead(HttpStatus.NoContent).end();
        },
    },
    [AppRoute.SetUserRole]: {
        access: RouteAccess.Admin,
        async handle({request, response, dataDir}) {
            await setUserRole({
                ...(await readJsonRequest({
                    request,
                    shape: postRequestShapes[AppRoute.SetUserRole],
                })),
                dataDir,
            });
            response.writeHead(HttpStatus.NoContent).end();
        },
    },
    [AppRoute.SetUserPassword]: {
        access: RouteAccess.Admin,
        async handle({request, response, dataDir}) {
            await setUserPassword({
                ...(await readJsonRequest({
                    request,
                    shape: postRequestShapes[AppRoute.SetUserPassword],
                })),
                dataDir,
            });
            response.writeHead(HttpStatus.NoContent).end();
        },
    },
    [AppRoute.RemoveUser]: {
        access: RouteAccess.Admin,
        async handle({request, response, dataDir, fileRecords}) {
            await removeUser({
                ...(await readJsonRequest({
                    request,
                    shape: postRequestShapes[AppRoute.RemoveUser],
                })),
                dataDir,
                fileRecords,
            });
            response.writeHead(HttpStatus.NoContent).end();
        },
    },
} as const satisfies Record<
    | SettingsPageRoute
    | AppRoute.Users
    | AppRoute.AddUser
    | AppRoute.SetUserRole
    | AppRoute.SetUserPassword
    | AppRoute.RemoveUser,
    RouteDefinition
>;
