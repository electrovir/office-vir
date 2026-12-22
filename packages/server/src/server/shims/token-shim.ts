import {checkValidShape, defineShape, optionalShape} from 'object-shape-tester';
import {findSessionUserSync} from '../users.js';

/** The claims of a token that lets a user edit or view a document. */
const editorTokenShape = defineShape({
    /** When the token was issued, in seconds since the epoch. */
    iat: optionalShape(0, {
        alsoUndefined: true,
    }),
    editorConfig: {
        user: {
            id: '',
        },
    },
});

/** The parts of the `jsonwebtoken` package this wraps. */
type JsonWebToken = Readonly<{
    verify(this: void, ...args: any[]): unknown;
    TokenExpiredError: new (message: string) => Error;
}>;

/**
 * `jsonwebtoken`, but `verify` also refuses, as expired, an editor token issued before its user's
 * password or role last changed. DocService gives every open editor a token that carries its
 * permissions for weeks, so a tab left open would otherwise keep the ones its user lost.
 */
export function createTokenShim<const Original extends JsonWebToken>({
    jsonWebToken,
    dataDir,
}: Readonly<{
    jsonWebToken: Original;
    dataDir: string;
}>) {
    return {
        ...jsonWebToken,
        /** Synchronous, since DocService uses its result right away. */
        verify(...args: Parameters<Original['verify']>) {
            const claims = jsonWebToken.verify(...args);
            if (
                checkValidShape(claims, editorTokenShape) &&
                !findSessionUserSync({
                    dataDir,
                    userName: claims.editorConfig.user.id,
                    sessionStartedAt: (claims.iat ?? 0) * 1000,
                })
            ) {
                throw new jsonWebToken.TokenExpiredError("The user's password or role changed.");
            }
            return claims;
        },
    };
}
