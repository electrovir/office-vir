import {assert} from '@augment-vir/assert';
import {arrayToObject} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {
    applyTextEdits,
    buildImageUrl,
    buildLinkReference,
    findLinkedPaths,
    findMovedLinkEdits,
} from './markdown-links.js';
import {AppRoute} from './server/app-route.js';

/** The path of `address`, then the name and value of each of its query parameters. */
function readAddress(address: string) {
    const [
        path,
        search,
    ] = address.split('?');
    return [
        path,
        ...new URLSearchParams(search).entries(),
    ].flat();
}

describe(buildImageUrl.name, () => {
    it('points every image at this server', () => {
        const sources = [
            'pics/a b.png',
            '../x%20y.png?v=1',
            '/top.svg',
            '../../../etc/x.png',
            '//example.com/a.png?x=1&y=2',
            'http://example.com/a.png',
            'data:image/png;base64,AAAA',
            'data:text/html,hi',
        ];

        assert.deepEquals(
            arrayToObject(sources, (source) => {
                return {
                    key: source,
                    value: readAddress(
                        buildImageUrl({
                            source,
                            documentName: 'notes/doc.md',
                        }),
                    ),
                };
            }),
            {
                'pics/a b.png': [
                    AppRoute.Image,
                    'name',
                    'notes/pics/a b.png',
                ],
                '../x%20y.png?v=1': [
                    AppRoute.Image,
                    'name',
                    'x y.png',
                ],
                '/top.svg': [
                    AppRoute.Image,
                    'name',
                    'top.svg',
                ],
                '../../../etc/x.png': [
                    AppRoute.Image,
                    'name',
                    'etc/x.png',
                ],
                '//example.com/a.png?x=1&y=2': [
                    AppRoute.RemoteImage,
                    'url',
                    'https://example.com/a.png?x=1&y=2',
                ],
                'http://example.com/a.png': [
                    AppRoute.RemoteImage,
                    'url',
                    'http://example.com/a.png',
                ],
                'data:image/png;base64,AAAA': [
                    'data:image/png;base64,AAAA',
                ],
                'data:text/html,hi': [
                    AppRoute.Image,
                    'name',
                    'notes/data:text/html,hi',
                ],
            },
        );
    });
});

describe(buildLinkReference.name, () => {
    it('writes a path relative to the document that its own image address reads back', () => {
        const documentName = 'notes/deep/doc.md';
        const imageNames = [
            'notes/deep/pics/a (1).png',
            'notes/shared.png',
            'top.png',
            'other/b.png',
        ];
        const references = imageNames.map((imageName) => {
            return buildLinkReference({
                linkedName: imageName,
                documentName,
            });
        });

        assert.deepEquals(
            {
                references,
                names: references.map((source) => {
                    return new URLSearchParams(
                        buildImageUrl({
                            source,
                            documentName,
                        }).split('?')[1],
                    ).get('name');
                }),
            },
            {
                references: [
                    'pics/a%20%281%29.png',
                    '../shared.png',
                    '../../top.png',
                    '../../other/b.png',
                ],
                names: imageNames,
            },
        );
    });
});

describe(findLinkedPaths.name, () => {
    it('lists each linked file once, leaving out everything that is not a path', () => {
        assert.deepEquals(
            findLinkedPaths({
                documentName: 'notes/doc.md',
                text: [
                    '![](pics/a.png) and again ![alt](./pics/a.png "title")',
                    '[![linked](<../with space.png>)](https://example.com) [![again](pics/a.png)](outer.md)',
                    '![](/top.png?size=2) ![](https://example.com/b.png) ![](data:image/png;base64,AA==)',
                    '[a document](other.md#part) [a section](#part) [mail](mailto:someone@example.com)',
                    '![](pics/copy(1).png)',
                ].join('\n'),
            }),
            [
                'notes/pics/a.png',
                'with space.png',
                'notes/outer.md',
                'top.png',
                'notes/other.md',
                'notes/pics/copy(1).png',
            ],
        );
    });
});

describe(findMovedLinkEdits.name, () => {
    function rewrite({
        text,
        from,
        to,
    }: Readonly<{
        text: string;
        from: string;
        to: string;
    }>) {
        return applyTextEdits(
            text,
            findMovedLinkEdits({
                text,
                documentName: 'notes/doc.md',
                from,
                to,
            }),
        );
    }

    it('keeps the rest of a link that spells the moved folder with another length', () => {
        assert.strictEquals(
            rewrite({
                text: '![](/SS/a.png)',
                from: '\u00DF',
                to: 'art',
            }),
            '![](/art/a.png)',
        );
    });
    it('rewrites only the links that the move breaks', () => {
        const text =
            '![a](pics/a.png) text ![b](../b.png "title") ![top](/pics/top.png#part) [doc](pics/a.png) [mail](mailto:someone@example.com) [here](#part)';

        assert.deepEquals(
            {
                imageMoved: rewrite({
                    text,
                    from: 'notes/pics/a.png',
                    to: 'art/a (1).png',
                }),
                imageFolderMoved: rewrite({
                    text,
                    from: 'pics',
                    to: 'notes/top pics',
                }),
                documentMoved: rewrite({
                    text,
                    from: 'notes/doc.md',
                    to: 'doc.md',
                }),
                documentAndImagesMoved: rewrite({
                    text,
                    from: 'notes',
                    to: 'archive/notes',
                }),
                unrelatedMoved: rewrite({
                    text,
                    from: 'notes/pics/other.png',
                    to: 'other.png',
                }),
            },
            {
                imageMoved:
                    '![a](../art/a%20%281%29.png) text ![b](../b.png "title") ![top](/pics/top.png#part) [doc](../art/a%20%281%29.png) [mail](mailto:someone@example.com) [here](#part)',
                imageFolderMoved:
                    '![a](pics/a.png) text ![b](../b.png "title") ![top](/notes/top%20pics/top.png#part) [doc](pics/a.png) [mail](mailto:someone@example.com) [here](#part)',
                documentMoved:
                    '![a](notes/pics/a.png) text ![b](b.png "title") ![top](/pics/top.png#part) [doc](notes/pics/a.png) [mail](mailto:someone@example.com) [here](#part)',
                documentAndImagesMoved:
                    '![a](pics/a.png) text ![b](../../b.png "title") ![top](/pics/top.png#part) [doc](pics/a.png) [mail](mailto:someone@example.com) [here](#part)',
                unrelatedMoved: text,
            },
        );
    });
});
