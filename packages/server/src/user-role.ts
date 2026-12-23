/** What a user may do. Each one's abilities are in {@link userRoles}. */
export enum UserRole {
    Admin = 'admin',
    Normal = 'normal',
    Restricted = 'restricted',
}

export const userRoles: Readonly<
    Record<
        UserRole,
        {
            label: string;
            description: string;
            /** May add and remove users, change their roles and passwords, and check for updates. */
            canManageUsers: boolean;
            /** May change every file. Without it, a user may only change what they created. */
            canModifyEveryFile: boolean;
        }
    >
> = {
    [UserRole.Admin]: {
        label: 'Admin',
        description:
            'Can edit every file, add and remove users, change their roles and passwords, and check for updates.',
        canManageUsers: true,
        canModifyEveryFile: true,
    },
    [UserRole.Normal]: {
        label: 'Normal',
        description: 'Can edit every file.',
        canManageUsers: false,
        canModifyEveryFile: true,
    },
    [UserRole.Restricted]: {
        label: 'Restricted',
        description: 'Can open every file, but only edit files this account owns.',
        canManageUsers: false,
        canModifyEveryFile: false,
    },
};

export const missingAdminMessage = 'There must be at least one admin.';

/** Whether anyone among users with these roles could add another user. */
export function hasUserManager(roles: ReadonlyArray<UserRole>) {
    return roles.some((userRole) => userRoles[userRole].canManageUsers);
}
