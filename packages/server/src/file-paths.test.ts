import {assert} from '@augment-vir/assert';
import {getObjectTypedEntries, replaceExtension} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {stat} from 'node:fs/promises';
import {basename} from 'node:path';
import {appScriptSourcePaths} from './file-paths.js';

describe('appScriptSourcePaths', () => {
    it('points each app script at an existing source file of the same name', async () => {
        await Promise.all(
            getObjectTypedEntries(appScriptSourcePaths).map(
                async ([
                    appScript,
                    sourcePath,
                ]) => {
                    assert.isTrue((await stat(sourcePath)).isFile());
                    assert.strictEquals(
                        replaceExtension({
                            path: basename(sourcePath),
                            newExtension: '.js',
                        }),
                        appScript,
                    );
                },
            ),
        );
    });
});
