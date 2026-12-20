import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {applyConfigFile} from './config-file.js';

/** Runs `callback` with the path of a config file named `fileName` that holds `contents`. */
async function withConfigFile(
    {
        fileName,
        contents,
    }: Readonly<{
        fileName: string;
        contents: string;
    }>,
    callback: (configPath: string) => Promise<void>,
) {
    const dir = await mkdtemp(join(tmpdir(), 'office-vir-config-'));
    try {
        const configPath = join(dir, fileName);
        await writeFile(configPath, contents);
        await callback(configPath);
    } finally {
        await rm(dir, {
            recursive: true,
            force: true,
        });
    }
}

const noFlags = {
    port: false,
    dataDir: false,
    httpsCert: false,
} as const;

describe(applyConfigFile.name, () => {
    it('leaves the args alone without a config file, with the missing ones not given', async () => {
        assert.deepEquals(
            await applyConfigFile({
                port: 8231,
                config: false,
            }),
            {
                ...noFlags,
                port: 8231,
            },
        );
    });
    it('reads settings from a JSON file, with paths relative to it', async () => {
        await withConfigFile(
            {
                fileName: 'office.json',
                contents: JSON.stringify({
                    dataDir: 'data',
                    httpsCert: '/certs/office.crt',
                }),
            },
            async (configPath) => {
                assert.deepEquals(
                    await applyConfigFile({
                        config: configPath,
                    }),
                    {
                        port: false,
                        dataDir: join(configPath, '..', 'data'),
                        httpsCert: '/certs/office.crt',
                    },
                );
            },
        );
    });
    it('reads the default export of a TypeScript file', async () => {
        await withConfigFile(
            {
                fileName: 'office.ts',
                contents: 'const port: number = 8500;\nexport default {port};\n',
            },
            async (configPath) => {
                assert.deepEquals(
                    await applyConfigFile({
                        ...noFlags,
                        config: configPath,
                    }),
                    {
                        ...noFlags,
                        port: 8500,
                    },
                );
            },
        );
    });
    it('lets flags override the file', async () => {
        const flags = {
            port: 0,
            dataDir: '/from-flag',
            httpsCert: '/from-flag.crt',
        };
        await withConfigFile(
            {
                fileName: 'office.json',
                contents: JSON.stringify({
                    port: 8500,
                    dataDir: '/from-file',
                    httpsCert: '/from-file.crt',
                }),
            },
            async (configPath) => {
                assert.deepEquals(
                    await applyConfigFile({
                        ...flags,
                        config: configPath,
                    }),
                    flags,
                );
            },
        );
    });
    it('rejects a file with an unknown setting', async () => {
        await withConfigFile(
            {
                fileName: 'office.json',
                contents: JSON.stringify({
                    prot: 8500,
                }),
            },
            async (configPath) => {
                await assert.throws(
                    applyConfigFile({
                        ...noFlags,
                        config: configPath,
                    }),
                );
            },
        );
    });
});
