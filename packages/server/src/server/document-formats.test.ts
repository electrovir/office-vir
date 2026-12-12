import {assert} from '@augment-vir/assert';
import {arrayToObject} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {findDocument, findSafePath} from './document-formats.js';

describe(findSafePath.name, () => {
    it('refuses every path that could leave the documents folder or reach a hidden file', () => {
        const paths = [
            'taxes/2026.xlsx',
            'notes.md',
            '',
            '/etc/passwd.docx',
            'taxes//2026.xlsx',
            'taxes/',
            '../secret.docx',
            'taxes/../../secret.docx',
            '.hidden/doc.docx',
            'taxes/.doc.docx',
            String.raw`taxes\..\secret.docx`,
        ];

        assert.deepEquals(
            arrayToObject(paths, (path) => {
                return {
                    key: path,
                    value: !!findSafePath(path),
                };
            }),
            {
                'taxes/2026.xlsx': true,
                'notes.md': true,
                '': false,
                '/etc/passwd.docx': false,
                'taxes//2026.xlsx': false,
                'taxes/': false,
                '../secret.docx': false,
                'taxes/../../secret.docx': false,
                '.hidden/doc.docx': false,
                'taxes/.doc.docx': false,
                [String.raw`taxes\..\secret.docx`]: false,
            },
        );
    });
});

describe(findDocument.name, () => {
    it('finds only safe paths of supported documents', () => {
        assert.deepEquals(
            [
                'taxes/2026.xlsx',
                'taxes/2026.txt',
                '../2026.xlsx',
            ].map((name) => findDocument(name)?.name),
            [
                'taxes/2026.xlsx',
                undefined,
                undefined,
            ],
        );
    });
});
