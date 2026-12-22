import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {findPathSpelling, isPathWithin} from './path-key.js';

describe(findPathSpelling.name, () => {
    it('matches every letter case and accent form of a path, and no other path', () => {
        assert.deepEquals(
            (
                [
                    [
                        'Taxes/Notes.md',
                        'TAXES/notes.MD',
                    ],
                    [
                        'caf\u00E9.md',
                        'CAFE\u0301.md',
                    ],
                    [
                        '\u00DF.md',
                        'SS.md',
                    ],
                    [
                        '\u00DF.md',
                        '\u1E9E.md',
                    ],
                    [
                        'cafe.md',
                        'caf\u00E9.md',
                    ],
                ] as const
            ).map(
                ([
                    stored,
                    path,
                ]) => {
                    return (
                        findPathSpelling({
                            path,
                            paths: [stored],
                        }) === stored
                    );
                },
            ),
            [
                true,
                true,
                true,
                true,
                false,
            ],
        );
    });
    it('prefers the exact spelling, then the first one in order', () => {
        const paths = [
            'notes.md',
            'Notes.md',
        ];

        assert.deepEquals(
            [
                'notes.md',
                'Notes.md',
                'NOTES.md',
            ].map((path) => {
                return findPathSpelling({
                    path,
                    paths,
                });
            }),
            [
                'notes.md',
                'Notes.md',
                'Notes.md',
            ],
        );
    });
});

describe(isPathWithin.name, () => {
    it('finds a folder and what is inside it, but not a folder whose name only starts the same', () => {
        assert.deepEquals(
            [
                'TAXES',
                'Taxes/old/2020.xlsx',
                'taxes-old/2020.xlsx',
            ].map((path) => {
                return isPathWithin({
                    path,
                    parent: 'taxes',
                });
            }),
            [
                true,
                true,
                false,
            ],
        );
    });
});
