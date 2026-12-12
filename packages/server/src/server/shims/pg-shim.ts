import {check} from '@augment-vir/assert';
import {DeferredPromise} from '@augment-vir/common';
import type {PGlite, Results} from '@electric-sql/pglite';
import {EventEmitter} from 'node:events';

type QueryInput =
    | string
    | Readonly<{
          text: string;
          values?: ReadonlyArray<unknown> | undefined;
      }>;

const state: {
    database: PGlite | undefined;
    lockTail: Promise<void>;
} = {
    database: undefined,
    lockTail: Promise.resolve(),
};

/** Points every `Pool` at `database`. Call before Euro-Office makes its first query. */
export function connectPgShim(database: PGlite) {
    state.database = database;
}

/**
 * PGlite is one connection, so a client checked out with `Pool.connect` holds it until released.
 * Otherwise one client's `BEGIN` would wrap another client's queries in its transaction. Resolves
 * to the function that releases it.
 */
export async function acquireConnection() {
    const held = new DeferredPromise();
    const previous = state.lockTail;
    state.lockTail = previous.then(() => held.promise);
    await previous;
    return held.resolve;
}

const parsers = {
    /** `timestamp without time zone`, read as UTC. */
    1114(value: string) {
        // eslint-disable-next-line @virmator/no-raw-date -- `pg` returns a JS `Date` for timestamp columns and Euro-Office expects one.
        return new Date(`${value}+0000`);
    },
};

/**
 * Same as the `command` that `pg` reports: the statement's leading keyword, except that `WITH`
 * queries report `SELECT`.
 */
function extractCommand(sql: string) {
    const word = /^\s*(\w+)/.exec(sql)?.[1]?.toUpperCase() || '';
    return word === 'WITH' ? 'SELECT' : word;
}

function toPgResult(sql: string, result: Readonly<Results> | undefined) {
    return {
        command: extractCommand(sql),
        rows: result?.rows || [],
        /** PGlite reports 0 affected rows for a SELECT, where pg counts the rows it returned. */
        rowCount: result?.affectedRows || result?.rows.length || 0,
        fields: result?.fields || [],
    };
}

async function runQuery(input: QueryInput, values: ReadonlyArray<unknown> | undefined) {
    if (!state.database) {
        throw new Error('The pg shim was queried before connectPgShim was called.');
    }
    const sql = check.isString(input) ? input : input.text;
    const params = values || (check.isString(input) ? undefined : input.values);

    /** Only `exec` runs several `;`-separated statements, and only `query` takes parameters. */
    return params?.length
        ? toPgResult(
              sql,
              await state.database.query(sql, [...params], {
                  parsers,
              }),
          )
        : toPgResult(
              sql,
              (
                  await state.database.exec(sql, {
                      parsers,
                  })
              ).at(-1),
          );
}

/** The part of `pg`'s `Pool` that Euro-Office's `postgreConnector.js` uses. */
// eslint-disable-next-line unicorn/prefer-event-target -- `pg`'s Pool is an EventEmitter and Euro-Office subscribes with `.on`.
export class Pool extends EventEmitter {
    public async query(input: QueryInput, values?: ReadonlyArray<unknown> | undefined) {
        const release = await acquireConnection();
        try {
            return await runQuery(input, values);
        } finally {
            release();
        }
    }
    public async connect() {
        const release = await acquireConnection();
        return {
            query(input: QueryInput, values?: ReadonlyArray<unknown> | undefined) {
                return runQuery(input, values);
            },
            release,
        };
    }
    public end() {
        return Promise.resolve();
    }
}

/**
 * Euro-Office registers its date parsers and sets `defaults` when `postgreConnector.js` loads.
 * PGlite takes its parsers per query (see `parsers`), so these only have to accept the calls.
 */
export const types = {
    setTypeParser() {},
};

export const defaults = {};
