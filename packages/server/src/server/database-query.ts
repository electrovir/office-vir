import type {PGlite} from '@electric-sql/pglite';
import {acquireConnection} from './shims/pg-shim.js';

/**
 * Runs queries on `database`. DocService's clients share its one connection, so each query waits
 * for their transactions.
 */
export function createDatabaseQuery(database: PGlite) {
    return async function query<Row>(sql: string, params: ReadonlyArray<unknown> = []) {
        const release = await acquireConnection();
        try {
            return (await database.query<Row>(sql, [...params])).rows;
        } finally {
            release();
        }
    };
}
