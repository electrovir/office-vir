import {assert} from '@augment-vir/assert';
import {getObjectTypedEntries} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {ImageContentType} from './document-formats.js';
import {sniffImageContentType} from './image-content.js';

describe(sniffImageContentType.name, () => {
    it('names an image by its leading bytes and nothing else', () => {
        const files = {
            png: Buffer.from('89504e470d0a1a0a0000000d', 'hex'),
            jpeg: Buffer.from('ffd8ffe000104a464946', 'hex'),
            gif: Buffer.from('GIF89a rest'),
            webp: Buffer.from('RIFF\u0010\u0000\u0000\u0000WEBP rest', 'latin1'),
            svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
            svgWithProlog: Buffer.from(
                '\uFEFF<?xml version="1.0"?>\n<!-- drawn by hand -->\n<!DOCTYPE svg>\n<SVG width="1"/>',
            ),
            html: Buffer.from('<!doctype html><html><body><svg></svg></body></html>'),
            script: Buffer.from('<script>alert(1)</script><svg></svg>'),
            text: Buffer.from('GIF is a format'),
            empty: Buffer.from(''),
        };

        assert.deepEquals(
            getObjectTypedEntries(files).map(
                ([
                    name,
                    contents,
                ]) => {
                    return [
                        name,
                        sniffImageContentType(contents),
                    ];
                },
            ),
            [
                [
                    'png',
                    ImageContentType.Png,
                ],
                [
                    'jpeg',
                    ImageContentType.Jpeg,
                ],
                [
                    'gif',
                    ImageContentType.Gif,
                ],
                [
                    'webp',
                    ImageContentType.Webp,
                ],
                [
                    'svg',
                    ImageContentType.Svg,
                ],
                [
                    'svgWithProlog',
                    ImageContentType.Svg,
                ],
                [
                    'html',
                    undefined,
                ],
                [
                    'script',
                    undefined,
                ],
                [
                    'text',
                    undefined,
                ],
                [
                    'empty',
                    undefined,
                ],
            ],
        );
    });
});
