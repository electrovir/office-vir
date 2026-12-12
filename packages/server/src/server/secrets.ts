import {mapEnumToObject} from '@augment-vir/common';
import {readFileIfExists} from '@augment-vir/node';
import {generateNewJwtKeys} from 'auth-vir';
import {randomBytes} from 'node:crypto';
import {join} from 'node:path';
import {defineShape, enumShape, parseJsonWithShape, recordShape} from 'object-shape-tester';
import {DataEntry} from '../file-paths.js';
import {replaceFile} from '../util/replace-file.js';

/** The HS256 secrets DocService's `services.CoAuthoring.secret` config takes, one per use. */
export enum DocServiceSecret {
    /** Signs the editor config that a browser opens a document with. */
    Inbox = 'inbox',
    /** Signs DocService's requests to load and save documents. */
    Outbox = 'outbox',
    /** Signs the session tokens DocService hands the editors. */
    Session = 'session',
}

const secretsShape = defineShape({
    /** Signs the links that DocService hands out to stored files. */
    storage: '',
    docService: recordShape({
        keys: enumShape(DocServiceSecret),
        values: '',
    }),
    /** Signs and encrypts login sessions. */
    sessionKeys: {
        encryptionKey: '',
        signingKey: '',
    },
});

export type Secrets = typeof secretsShape.runtimeType;

function generateSecret() {
    return randomBytes(32).toString('hex');
}

/** Reads this server's secrets from `dataDir`, generating and saving them on the first run. */
export async function ensureSecrets(dataDir: string) {
    const secretsPath = join(dataDir, DataEntry.Secrets);
    const existing = await readFileIfExists(secretsPath);
    if (existing) {
        return parseJsonWithShape(existing, secretsShape);
    }
    const secrets: Secrets = {
        storage: generateSecret(),
        docService: mapEnumToObject(DocServiceSecret, () => generateSecret()),
        sessionKeys: await generateNewJwtKeys(),
    };
    await replaceFile({
        filePath: secretsPath,
        contents: JSON.stringify(secrets),
        mode: 0o600,
    });
    return secrets;
}
