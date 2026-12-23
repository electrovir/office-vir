import {HttpStatus} from '@augment-vir/common';
import {postRequestShapes} from '../post-request-shapes.js';
import {type usersListShape} from '../users-api.js';
import {AppRoute, RouteAccess, type RouteDefinition} from './app-route.js';
import {readJsonRequest, sendJson} from './route-helpers.js';
import {addUser, listUsers, removeUser, setUserPassword, setUserRole} from './users.js';

/** The routes that admins manage users with. */
export const settingsRoutes = {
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
    | AppRoute.Users
    | AppRoute.AddUser
    | AppRoute.SetUserRole
    | AppRoute.SetUserPassword
    | AppRoute.RemoveUser,
    RouteDefinition
>;
