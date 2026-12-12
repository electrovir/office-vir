import {HttpStatus} from '@augment-vir/common';
import {readFile} from 'node:fs/promises';
import {buildLegalFilePath, LegalFile} from '../file-paths.js';
import {AppRoute, RouteAccess, type RouteDefinition} from './app-route.js';
import {pageStyle, sendHtml} from './html.js';

function createLegalFileRoute(legalFile: LegalFile) {
    return {
        access: RouteAccess.Public,
        async handle({response}) {
            const text = await readFile(buildLegalFilePath(legalFile), 'utf8');
            response.writeHead(HttpStatus.Ok, {
                'content-type': 'text/plain; charset=utf-8',
            });
            response.end(text);
        },
    } satisfies RouteDefinition;
}

/**
 * The legal notices that the AGPL and Euro-Office's additional terms require a modified version to
 * show its users: who the original developer is, that this version is modified, the license, and
 * where its source is.
 */
export const aboutRoutes = {
    [AppRoute.About]: {
        access: RouteAccess.Public,
        handle({response}) {
            sendHtml(response, {
                title: 'About office-vir',
                head: pageStyle,
                body: [
                    '<main><h1>About office-vir</h1>',
                    '<p>The document, spreadsheet, and presentation editors are Euro-Office, which is based on the original ONLYOFFICE software developed by Ascensio System SIA. This server runs a version of it that office-vir modified.</p>',
                    '<p>office-vir is not affiliated with or endorsed by Ascensio System SIA or the Euro-Office contributors.</p>',
                    `<p>Euro-Office and office-vir's modifications to it are free software under the <a href="${AppRoute.License}">GNU Affero General Public License version 3</a>, with no warranty. Read the <a href="${AppRoute.Notice}">notices</a> for what was modified and the licenses of everything included.</p>`,
                    '<p>Get the source code at <a href="https://github.com/electrovir/office-vir">github.com/electrovir/office-vir</a>.</p>',
                    `<p><a href="${AppRoute.List}">Back to documents</a></p>`,
                    '</main>',
                ].join(''),
            });
        },
    },
    [AppRoute.License]: createLegalFileRoute(LegalFile.License),
    [AppRoute.Notice]: createLegalFileRoute(LegalFile.Notice),
} as const satisfies Record<AppRoute.About | AppRoute.License | AppRoute.Notice, RouteDefinition>;
