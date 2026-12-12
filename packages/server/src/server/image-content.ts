import {type AnyByteSize, getEnumValues} from '@augment-vir/common';
import {ImageContentType} from './document-formats.js';

/** How many leading bytes of a file {@link sniffImageContentType} reads. */
export const imageSniffSize = {
    bytes: 4096,
} as const satisfies AnyByteSize;

/** Whether the leading bytes of a file are those of each kind of image. */
const imageSignatures: Readonly<Record<ImageContentType, (head: Readonly<Buffer>) => boolean>> = {
    [ImageContentType.Png](head) {
        return head.toString('hex', 0, 8) === '89504e470d0a1a0a';
    },
    [ImageContentType.Jpeg](head) {
        return head.toString('hex', 0, 3) === 'ffd8ff';
    },
    [ImageContentType.Gif](head) {
        return /^GIF8[79]a/.test(head.toString('latin1', 0, 6));
    },
    [ImageContentType.Webp](head) {
        return /^RIFF[\s\S]{4}WEBP/.test(head.toString('latin1', 0, 12));
    },
    /**
     * An `<svg>` root, after any XML declaration, comments, and doctype. A doctype's internal
     * subset is skipped by its closing `]`. A comment that holds a `>` is not recognized.
     */
    [ImageContentType.Svg](head) {
        return /^\s*(?:(?:<[?!][^>]*|\])>\s*)*<svg[\s>]/i.test(
            head.toString('utf8').replace(/^\uFEFF/, ''),
        );
    },
};

/**
 * The kind of image `contents` holds, read from its leading bytes and not from any name or header,
 * or `undefined` when it is none this server serves.
 */
export function sniffImageContentType(contents: Readonly<Uint8Array>) {
    const head = Buffer.from(contents.subarray(0, imageSniffSize.bytes));
    return getEnumValues(ImageContentType).find((contentType) => {
        return imageSignatures[contentType](head);
    });
}
