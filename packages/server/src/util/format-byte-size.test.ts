import {describe, itCases} from '@augment-vir/test';
import {formatByteSize} from './format-byte-size.js';

describe(formatByteSize.name, () => {
    itCases(formatByteSize, [
        {
            it: 'handles an empty file',
            input: {
                bytes: 0,
            },
            expect: '0 bytes',
        },
        {
            it: 'keeps a size below a kilobyte in bytes',
            input: {
                bytes: 1023,
            },
            expect: '1,023 bytes',
        },
        {
            it: 'uses the largest unit that the size fills',
            input: {
                megabytes: 1.5,
            },
            expect: '1.5 MB',
        },
    ]);
});
