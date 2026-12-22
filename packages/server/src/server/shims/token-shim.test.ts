import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {PGlite} from '@electric-sql/pglite';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {UserRole} from '../../user-role.js';
import {createFileRecords} from '../file-records.js';
import {addUser, saveUser, setUserRole} from '../users.js';
import {createTokenShim} from './token-shim.js';

describe(createTokenShim.name, () => {
    it("refuses an editor token from before its user's role changed", async () => {
        const dataDir = await mkdtemp(join(tmpdir(), 'office-vir-token-'));
        try {
            await saveUser({
                dataDir,
                userName: 'alice',
                password: 'alice password',
            });
            await addUser({
                dataDir,
                fileRecords: await createFileRecords(new PGlite()),
                userName: 'bob',
                password: 'bob password',
                userRole: UserRole.Normal,
            });
            await setUserRole({
                dataDir,
                userName: 'bob',
                userRole: UserRole.Restricted,
            });
            const tokenShim = createTokenShim({
                jsonWebToken: {
                    /** Takes the claims themselves as the token. */
                    verify(claims: unknown) {
                        return claims;
                    },
                    TokenExpiredError: Error,
                },
                dataDir,
            });
            const nowSeconds = Date.now() / 1000;
            function isAccepted(claims: unknown) {
                try {
                    return tokenShim.verify(claims) === claims;
                } catch {
                    return false;
                }
            }
            function buildEditorToken(userName: string, issuedAt: number | undefined) {
                return {
                    iat: issuedAt,
                    document: {
                        key: 'doc',
                    },
                    editorConfig: {
                        mode: 'edit',
                        user: {
                            id: userName,
                            name: userName,
                        },
                    },
                };
            }

            assert.deepEquals(
                {
                    issuedAfter: isAccepted(buildEditorToken('bob', nowSeconds + 1)),
                    issuedBefore: isAccepted(buildEditorToken('bob', nowSeconds - 60)),
                    withoutIssueTime: isAccepted(buildEditorToken('bob', undefined)),
                    unknownUser: isAccepted(buildEditorToken('carol', nowSeconds + 1)),
                    imageToken: isAccepted({
                        images: [],
                    }),
                },
                {
                    issuedAfter: true,
                    issuedBefore: false,
                    withoutIssueTime: false,
                    unknownUser: false,
                    imageToken: true,
                },
            );
        } finally {
            await rm(dataDir, {
                recursive: true,
                force: true,
            });
        }
    });
});
