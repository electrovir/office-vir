import {log, type MaybePromise} from '@augment-vir/common';
import {readFileIfExists} from '@augment-vir/node';
import {doesPasswordMatchHash, hashPassword} from 'auth-vir';
import {watch} from 'node:fs';
import {join} from 'node:path';
import {defineShape, parseJsonWithShape, recordShape} from 'object-shape-tester';
import {DataEntry} from '../file-paths.js';
import {replaceFile} from '../util/replace-file.js';

/** Each user's password hash, keyed by the name they log in with. */
const usersShape = defineShape(
    recordShape({
        keys: '',
        values: {
            passwordHash: '',
            /**
             * When the password was last saved, in milliseconds since the epoch. Every session that
             * started before it is refused, so a password change logs out every old session.
             */
            sessionsValidAfter: 0,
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

/**
 * Adds a user, or replaces the password of the user already named `userName` and ends all of their
 * sessions.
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
    await replaceFile({
        filePath: buildUsersPath(dataDir),
        contents: JSON.stringify({
            ...(await readUsers(dataDir)),
            [userName]: {
                passwordHash,
                sessionsValidAfter: Date.now(),
            },
        }),
        mode: 0o600,
    });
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

/**
 * Whether a session for `userName` that started at `sessionStartedAt` (milliseconds since the
 * epoch) still counts: the user is saved and hasn't changed their password since.
 */
export async function isSessionValid({
    dataDir,
    userName,
    sessionStartedAt,
}: Readonly<{
    dataDir: string;
    userName: string;
    sessionStartedAt: number;
}>) {
    const sessionsValidAfter = (await readUsers(dataDir))[userName]?.sessionsValidAfter;
    return sessionsValidAfter != undefined && sessionStartedAt >= sessionsValidAfter;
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
