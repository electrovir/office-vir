import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {listParentFolders} from './list-parent-folders.js';

describe(listParentFolders.name, () => {
    it('lists the folders a path is in, outermost first, and none for a top level path', () => {
        assert.deepEquals(
            [
                'taxes/old/2020.xlsx',
                'notes.md',
            ].map(listParentFolders),
            [
                [
                    'taxes',
                    'taxes/old',
                ],
                [],
            ],
        );
    });
});
