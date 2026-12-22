import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {installTokenShim} from './module-shims.js';
import {serverDir} from './server-require.js';
import {saveUser} from './users.js';

describe(installTokenShim.name, () => {
    it("makes DocService's own jsonwebtoken refuse an outdated editor token", async () => {
        const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-shims-'));
        try {
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'alice password',
            });
            installTokenShim(dataDir);
            const jsonWebToken = createRequire(
                join(serverDir, 'DocService', 'sources', 'DocsCoServer.js'),
            )('jsonwebtoken');
            const token = jsonWebToken.sign(
                {
                    editorConfig: {
                        user: {
                            id: 'alice',
                        },
                    },
                    iat: Math.floor(Date.now() / 1000) - 60,
                },
                'secret',
            );

            await assert.throws(() => jsonWebToken.verify(token, 'secret'), {
                matchConstructor: jsonWebToken.TokenExpiredError,
            });
        } finally {
            await rm(dataDir, {
                recursive: true,
                force: true,
            });
        }
    });
});
