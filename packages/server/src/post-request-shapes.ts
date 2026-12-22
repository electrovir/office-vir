import {moveRequestShape, pathRequestShape} from './library-api.js';
import {AppRoute} from './server/app-route.js';
import {
    addUserRequestShape,
    removeUserRequestShape,
    setUserPasswordRequestShape,
    setUserRoleRequestShape,
} from './users-api.js';

/** The JSON body that each route which changes files or users takes. */
export const postRequestShapes = {
    [AppRoute.CreateDocument]: pathRequestShape,
    [AppRoute.CreateFolder]: pathRequestShape,
    [AppRoute.Trash]: pathRequestShape,
    [AppRoute.Move]: moveRequestShape,
    [AppRoute.AddUser]: addUserRequestShape,
    [AppRoute.SetUserRole]: setUserRoleRequestShape,
    [AppRoute.SetUserPassword]: setUserPasswordRequestShape,
    [AppRoute.RemoveUser]: removeUserRequestShape,
} as const;
