const {baseConfig} = require('@virmator/spellcheck/configs/cspell.config.base.cjs');

module.exports = {
    ...baseConfig,
    ignorePaths: [
        ...baseConfig.ignorePaths,
        'packages/server/vendor/',
        'packages/server/LICENSE-AGPL',
        'packages/server/document-templates/LICENSE',
    ],
    words: [
        ...baseConfig.words,
        'allfonts',
        'Ascensio',
        'ONLYOFFICE',
        'doct',
        'pdfmake',
        'documentserver',
        'postgre',
        'sdkjs',
        'taskqueue',
    ],
};
