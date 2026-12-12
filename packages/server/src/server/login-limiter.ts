import {type AnyDuration} from 'date-vir';

/** How long a count lasts, from the first attempt it counts. Later attempts don't extend it. */
const attemptWindow = {
    milliseconds: 900_000,
} as const satisfies AnyDuration;

/** Leaves room to fumble one's own password, while stopping guesses against one name. */
const maxAttemptsPerName = 10;

/**
 * Higher than a name's, so a household behind one address still fits, while a spray across names
 * does not.
 */
const maxFailuresPerAddress = 100;

/**
 * Slows down password guessing with a count per name and per address that resets every window. A
 * name's count includes every login attempt, and a successful login clears it. An address's count
 * includes only failures, so logging into one account can't reset guessing at others.
 */
export function createLoginLimiter() {
    const counts = new Map<
        string,
        {
            count: number;
            startedAt: number;
        }
    >();

    function readCount(key: string, now: number) {
        const current = counts.get(key);
        return current && now - current.startedAt < attemptWindow.milliseconds
            ? current
            : undefined;
    }

    /** Returns the key's count in the current window, this attempt included. */
    function countAttempt(key: string) {
        const now = Date.now();
        counts.forEach((_count, eachKey) => {
            if (!readCount(eachKey, now)) {
                counts.delete(eachKey);
            }
        });
        const current = readCount(key, now);
        const next = current
            ? {
                  ...current,
                  count: current.count + 1,
              }
            : {
                  count: 1,
                  startedAt: now,
              };
        counts.set(key, next);
        return next.count;
    }

    return {
        /**
         * Counts an attempt to log in from `address` as `userName`. Returns whether either has used
         * up its budget, in which case the password must not be checked.
         */
        isLimitedAfterAttempt({userName, address}: Readonly<{userName: string; address: string}>) {
            return (
                (readCount(`address ${address}`, Date.now())?.count ?? 0) >=
                    maxFailuresPerAddress ||
                /** Counted before the password check, so probing unknown names costs the same. */
                countAttempt(`name ${userName}`) > maxAttemptsPerName
            );
        },
        recordFailure(address: string) {
            countAttempt(`address ${address}`);
        },
        /** Gives back a name's attempts in the current window, after it logs in. */
        recordSuccess(userName: string) {
            counts.delete(`name ${userName}`);
        },
    };
}
