import {assert} from '@augment-vir/assert';
import {wait} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {PGlite} from '@electric-sql/pglite';
import {connectPgShim, Pool} from './pg-shim.js';

async function createPool() {
    const database = new PGlite();
    await database.waitReady;
    connectPgShim(database);
    return new Pool();
}

describe(Pool.name, () => {
    it('holds back other queries while a client is checked out', async () => {
        const pool = await createPool();
        const events: string[] = [];
        const client = await pool.connect();
        await client.query('BEGIN');

        const poolQuery = pool.query('SELECT 1').then(() => events.push('pool query'));
        await wait({
            milliseconds: 10,
        });
        await client.query('ROLLBACK');
        events.push('release');
        client.release();
        await poolQuery;

        assert.deepEquals(events, [
            'release',
            'pool query',
        ]);
    });
    it('runs scripts without parameters and reads timestamps as UTC', async () => {
        const pool = await createPool();

        const script = await pool.query(
            "CREATE TABLE times (id int, at timestamp); INSERT INTO times VALUES (1, '2026-01-02 03:04:05'); SELECT id FROM times",
        );
        const select = await pool.query(
            {
                text: 'WITH matches AS (SELECT * FROM times WHERE id = $1) SELECT at FROM matches',
            },
            [
                1,
            ],
        );

        assert.deepEquals(
            {
                scriptRows: script.rows,
                selectCommand: select.command,
                selectRows: select.rows,
            },
            {
                scriptRows: [
                    {
                        id: 1,
                    },
                ],
                selectCommand: 'SELECT',
                selectRows: [
                    {
                        // eslint-disable-next-line @virmator/no-raw-date -- The shim's parser returns a JS `Date`, as `pg` does.
                        at: new Date('2026-01-02T03:04:05Z'),
                    },
                ],
            },
        );
    });
});
