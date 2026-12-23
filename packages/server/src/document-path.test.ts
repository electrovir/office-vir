import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {buildDocumentPath, findDocumentId} from './document-path.js';
import {AppRoute} from './server/app-route.js';

describe(findDocumentId.name, () => {
    it('gives the id as it is stored, whatever its letter case, and only from a file path', () => {
        const fileId = 'b1f3a9d2-5c64-4e8a-9f07-2d6c8e1a4b35';

        assert.deepEquals(
            [
                buildDocumentPath(fileId),
                buildDocumentPath(fileId.toUpperCase()),
                fileId,
                AppRoute.Library,
            ].map(findDocumentId),
            [
                fileId,
                fileId,
                undefined,
                undefined,
            ],
        );
    });
});
