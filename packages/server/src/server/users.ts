import {assertWrap} from '@augment-vir/assert';
import {
    getObjectTypedEntries,
    getObjectTypedValues,
    HttpStatus,
    log,
    mapObjectValues,
    type MaybePromise,
    omitObjectKeys,
    PromiseQueue,
} from '@augment-vir/common';
import {readFileIfExists} from '@augment-vir/node';
import {doesPasswordMatchHash, hashPassword} from 'auth-vir';
import {readFileSync, watch} from 'node:fs';
import {join} from 'node:path';
import {
    defineShape,
    enumShape,
    optionalShape,
    parseJsonWithShape,
    recordShape,
} from 'object-shape-tester';
import {DataEntry} from '../file-paths.js';
import {hasUserManager, missingAdminMessage, UserRole, userRoles} from '../user-role.js';
import type {
    addUserRequestShape,
    removeUserRequestShape,
    setUserPasswordRequestShape,
    setUserRoleRequestShape,
} from '../users-api.js';
import {replaceFile} from '../util/replace-file.js';
import {RequestError} from './app-route.js';
import type {FileRecords} from './file-records.js';
import {namingQueue} from './naming-queue.js';

const credentialsShape = {
    passwordHash: '',
    /**
     * When the user's password or role was last saved, in milliseconds since the epoch. Every
     * session that started before it is refused, so either change logs out every old session, along
     * with any editor it still has open.
     */
    sessionsValidAfter: 0,
};

/** Every user, keyed by the name they log in with. */
const usersShape = defineShape(
    recordShape({
        keys: '',
        values: {
            ...credentialsShape,
            userRole: enumShape(UserRole),
        },
    }),
);

type Users = typeof usersShape.runtimeType;

/** {@link usersShape} as it was saved before users had roles. */
const usersWithoutRolesShape = defineShape(
    recordShape({
        keys: '',
        values: {
            ...credentialsShape,
            userRole: optionalShape(enumShape(UserRole), {
                alsoUndefined: true,
            }),
        },
    }),
);

/**
 * Checked in place of an unknown user's hash, so a wrong name takes as long to reject as a wrong
 * password and the timing doesn't reveal which names exist.
 */
const unknownUserHash = hashPassword(globalThis.crypto.randomUUID());

function buildUsersPath(dataDir: string) {
    return join(dataDir, DataEntry.Users);
}

async function readUsers(dataDir: string) {
    const contents = await readFileIfExists(buildUsersPath(dataDir));
    return contents ? parseJsonWithShape(contents, usersShape) : {};
}

function hasAdmin(users: Readonly<Users>) {
    return hasUserManager(getObjectTypedValues(users).map(({userRole}) => userRole));
}

/** Refuses with a 409 to leave no admin, since nobody could add another. */
function assertHasAdmin(users: Readonly<Users>) {
    if (!hasAdmin(users)) {
        throw new RequestError({
            status: HttpStatus.Conflict,
            message: missingAdminMessage,
        });
    }
}

/** The admin in `users` who was added before every other one. */
function pickFirstAdminName(users: Readonly<Users>) {
    /**
     * An object lists its keys in the order they were added, apart from whole numbers, which
     * {@link assertValidUserName} refuses.
     */
    const firstAdmin = getObjectTypedEntries(users).find(
        ([
            ,
            {userRole},
        ]) => userRoles[userRole].canManageUsers,
    );
    return assertWrap.isDefined(firstAdmin, missingAdminMessage)[0];
}

/**
 * The current admin who was added before every other one. They become the owner of each file whose
 * creator isn't known.
 */
export async function getFirstAdminName(dataDir: string) {
    return pickFirstAdminName(await readUsers(dataDir));
}

/**
 * Who owns what `userName` just created: `userName`, or the first admin when `userName` was removed
 * during the request, such as a long upload.
 */
export async function getOwnerName({
    dataDir,
    userName,
}: Readonly<{dataDir: string; userName: string}>) {
    const users = await readUsers(dataDir);
    return Object.hasOwn(users, userName) ? userName : pickFirstAdminName(users);
}

/** The user named `userName`, or a 404. */
function getUser(users: Readonly<Users>, userName: string) {
    const user = Object.hasOwn(users, userName) ? users[userName] : undefined;
    if (!user) {
        throw new RequestError({
            status: HttpStatus.NotFound,
            message: `'${userName}' does not exist.`,
        });
    }
    return user;
}

/**
 * Refuses, with a 400, a name nobody could type reliably, or one that is only digits, which would
 * be listed before every other user in the users file no matter when it was added.
 */
function assertValidUserName(userName: string) {
    if (!userName || userName !== userName.trim()) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: 'A user needs a name that does not start or end with a space.',
        });
    } else if (/^\d+$/.test(userName)) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: 'A name cannot be only digits.',
        });
    }
}

function assertValidPassword(password: string) {
    if (!password) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: 'The password cannot be empty.',
        });
    }
}

async function writeUsers({dataDir, users}: Readonly<{dataDir: string; users: Readonly<Users>}>) {
    await replaceFile({
        filePath: buildUsersPath(dataDir),
        contents: JSON.stringify(users),
        mode: 0o600,
    });
}

/** Two overlapping updates would each write back the users they read, losing the other's change. */
const updateQueue = new PromiseQueue();

async function updateUsers(
    dataDir: string,
    update: (users: Readonly<Users>) => MaybePromise<Readonly<Users>>,
) {
    await updateQueue.add(async () => {
        const users = await readUsers(dataDir);
        const updatedUsers = await update(users);
        if (updatedUsers !== users) {
            await writeUsers({
                dataDir,
                users: updatedUsers,
            });
        }
    });
}

/**
 * Gives a role to every user saved before there were roles. The one whose password was saved
 * longest ago becomes the admin, since whoever set the server up added themselves first.
 */
export async function backfillUserRoles(dataDir: string) {
    const contents = await readFileIfExists(buildUsersPath(dataDir));
    const users = contents ? parseJsonWithShape(contents, usersWithoutRolesShape) : {};
    if (getObjectTypedValues(users).every(({userRole}) => userRole)) {
        return;
    }
    const oldestUserName = getObjectTypedEntries(users).toSorted(
        (
            [
                ,
                first,
            ],
            [
                ,
                second,
            ],
        ) => first.sessionsValidAfter - second.sessionsValidAfter,
    )[0]?.[0];
    await writeUsers({
        dataDir,
        users: mapObjectValues(users, (userName, user) => {
            return {
                ...user,
                userRole:
                    user.userRole ||
                    (userName === oldestUserName ? UserRole.Admin : UserRole.Normal),
            };
        }),
    });
}

/**
 * Adds a user, or replaces the password of the user already named `userName` and ends all of their
 * sessions. The first user is an admin and later ones are normal, until an admin changes that.
 */
export async function saveUser({
    dataDir,
    userName,
    password,
}: Readonly<{
    dataDir: string;
    userName: string;
    password: string;
}>) {
    const passwordHash = await hashPassword(password);
    await updateUsers(dataDir, (users) => {
        const savedUser = Object.hasOwn(users, userName) ? users[userName] : undefined;
        if (!savedUser) {
            assertValidUserName(userName);
        }
        return {
            ...users,
            [userName]: {
                passwordHash,
                sessionsValidAfter: Date.now(),
                userRole:
                    savedUser?.userRole || (hasAdmin(users) ? UserRole.Normal : UserRole.Admin),
            },
        };
    });
}

/**
 * Adds a user, refusing a name that is taken with a 409 and an invalid name or missing password
 * with a 400.
 */
export async function addUser({
    dataDir,
    userName,
    password,
    userRole,
    fileRecords,
}: Readonly<{dataDir: string; fileRecords: FileRecords} & typeof addUserRequestShape.runtimeType>) {
    assertValidUserName(userName);
    assertValidPassword(password);
    const passwordHash = await hashPassword(password);
    await updateUsers(dataDir, async (users) => {
        if (Object.hasOwn(users, userName)) {
            throw new RequestError({
                status: HttpStatus.Conflict,
                message: `'${userName}' already exists.`,
            });
        }
        /** Deleting someone from the users file by hand leaves their files recorded as theirs. */
        await fileRecords.changeOwner({
            from: userName,
            to: pickFirstAdminName(users),
        });
        return {
            ...users,
            [userName]: {
                passwordHash,
                sessionsValidAfter: Date.now(),
                userRole,
            },
        };
    });
}

/** Changes what a user may do and ends all of their sessions. */
export async function setUserRole({
    dataDir,
    userName,
    userRole,
}: Readonly<{dataDir: string} & typeof setUserRoleRequestShape.runtimeType>) {
    await updateUsers(dataDir, (users) => {
        const user = getUser(users, userName);
        if (user.userRole === userRole) {
            return users;
        }
        const updatedUsers = {
            ...users,
            [userName]: {
                ...user,
                sessionsValidAfter: Date.now(),
                userRole,
            },
        };
        assertHasAdmin(updatedUsers);
        return updatedUsers;
    });
}

/** Replaces an existing user's password and ends all of their sessions. */
export async function setUserPassword({
    dataDir,
    userName,
    password,
}: Readonly<{dataDir: string} & typeof setUserPasswordRequestShape.runtimeType>) {
    assertValidPassword(password);
    const passwordHash = await hashPassword(password);
    await updateUsers(dataDir, (users) => {
        return {
            ...users,
            [userName]: {
                ...getUser(users, userName),
                passwordHash,
                sessionsValidAfter: Date.now(),
            },
        };
    });
}

/**
 * Removes a user and ends all of their sessions. The first admin left becomes the owner of their
 * files, so that someone added later under the same name doesn't get them.
 */
export async function removeUser({
    dataDir,
    userName,
    fileRecords,
}: Readonly<
    {dataDir: string; fileRecords: FileRecords} & typeof removeUserRequestShape.runtimeType
>) {
    await namingQueue.add(async () => {
        await updateUsers(dataDir, async (users) => {
            getUser(users, userName);
            const updatedUsers = omitObjectKeys(users, [
                userName,
            ]);
            assertHasAdmin(updatedUsers);
            /** Before the user is gone, so removing them again retries this if it fails. */
            await fileRecords.changeOwner({
                from: userName,
                to: pickFirstAdminName(updatedUsers),
            });
            return updatedUsers;
        });
    });
}

/** Every user's name and role, by name. */
export async function listUsers(dataDir: string) {
    return getObjectTypedEntries(await readUsers(dataDir))
        .map(
            ([
                userName,
                {userRole},
            ]) => {
                return {
                    userName,
                    userRole,
                };
            },
        )
        .toSorted((first, second) => first.userName.localeCompare(second.userName));
}

/**
 * Calls `onChange` whenever the saved users change, including from another process such as
 * `office-vir-add-user`. The returned watcher doesn't keep the process running.
 */
export function watchUsers({
    dataDir,
    onChange,
}: Readonly<{dataDir: string; onChange: () => MaybePromise<void>}>) {
    return watch(dataDir, async (_eventType, fileName) => {
        if (fileName === DataEntry.Users) {
            try {
                await onChange();
            } catch (error) {
                log.error(error);
            }
        }
    }).unref();
}

type SessionStart = Readonly<{
    userName: string;
    sessionStartedAt: number;
}>;

function pickSessionUser(users: Readonly<Users>, {userName, sessionStartedAt}: SessionStart) {
    const user = users[userName];
    return user && sessionStartedAt >= user.sessionsValidAfter
        ? {
              userName,
              userRole: user.userRole,
          }
        : undefined;
}

/**
 * The user `userName`, when a session of theirs that started at `sessionStartedAt` (milliseconds
 * since the epoch) still counts: they are saved, and neither their password nor their role changed
 * since.
 */
export async function findSessionUser({
    dataDir,
    ...sessionStart
}: Readonly<{dataDir: string}> & SessionStart) {
    return pickSessionUser(await readUsers(dataDir), sessionStart);
}

/** Same as {@link findSessionUser} for a caller that can't wait, such as DocService's token check. */
export function findSessionUserSync({
    dataDir,
    ...sessionStart
}: Readonly<{dataDir: string}> & SessionStart) {
    return pickSessionUser(
        parseJsonWithShape(readFileSync(buildUsersPath(dataDir), 'utf8'), usersShape),
        sessionStart,
    );
}

/** Whether `password` is the password of the user named `userName`. `false` for an unknown user. */
export async function isUserPassword({
    dataDir,
    userName,
    password,
}: Readonly<{
    dataDir: string;
    userName: string;
    password: string;
}>) {
    const passwordHash = (await readUsers(dataDir))[userName]?.passwordHash;
    /** `doesPasswordMatchHash` throws on an empty password. */
    const isMatch =
        !!password &&
        (await doesPasswordMatchHash({
            hash: passwordHash || (await unknownUserHash),
            password,
        }));
    return isMatch && !!passwordHash;
}
