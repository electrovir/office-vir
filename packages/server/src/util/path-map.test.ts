import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {PathMap} from './path-map.js';

describe(PathMap.name, () => {
    it('has one entry for every letter case of a path, under the last one set', () => {
        const map = new PathMap([
            [
                'Notes.md',
                1,
            ],
            [
                'notes.md',
                2,
            ],
        ]);

        assert.deepEquals(
            {
                entries: [...map],
                value: map.get('NOTES.md'),
                isFound: map.has('NOTES.md'),
                isDeleted: map.delete('NOTES.md'),
                size: map.size,
            },
            {
                entries: [
                    [
                        'notes.md',
                        2,
                    ],
                ],
                value: 2,
                isFound: true,
                isDeleted: true,
                size: 0,
            },
        );
    });
});
