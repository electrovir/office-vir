import {defineShape, enumShape} from 'object-shape-tester';
import {UserRole} from './user-role.js';

/** What `AppRoute.Users` answers: every user, by name. */
export const usersListShape = defineShape([
    {
        userName: '',
        userRole: enumShape(UserRole),
    },
]);

/** The body of `AppRoute.AddUser`. */
export const addUserRequestShape = defineShape({
    userName: '',
    password: '',
    userRole: enumShape(UserRole),
});

/** The body of `AppRoute.SetUserRole`. */
export const setUserRoleRequestShape = defineShape({
    userName: '',
    userRole: enumShape(UserRole),
});

/** The body of `AppRoute.SetUserPassword`. */
export const setUserPasswordRequestShape = defineShape({
    userName: '',
    password: '',
});

/** The body of `AppRoute.RemoveUser`. */
export const removeUserRequestShape = defineShape({
    userName: '',
});
