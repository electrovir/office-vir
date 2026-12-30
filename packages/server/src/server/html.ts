import {HttpStatus, type PartialWithUndefined} from '@augment-vir/common';
import {readFile} from 'node:fs/promises';
import type {ServerResponse} from 'node:http';
import {buildIconFilePath, IconFile} from '../file-paths.js';
import {AppRoute} from './app-route.js';

export function escapeHtml(value: string) {
    return value.replaceAll(/[&<>"']/g, (character) => `&#${character.codePointAt(0)};`);
}

/** Inlined so that it also loads before sign-in. */
const favicon = `data:image/svg+xml,${encodeURIComponent(await readFile(buildIconFilePath(IconFile.Favicon), 'utf8'))}`;

/** The look of the pages the server renders itself. */
export const pageStyle = `<style>
:root {color-scheme: light dark; font-family: system-ui, sans-serif;}
body {margin: 0; min-height: 100vh; display: flex; justify-content: center; align-items: center; background: light-dark(#f2f3f5, #1b1c1f);}
main {display: flex; flex-direction: column; gap: 16px; width: min(360px, 100vw - 32px); box-sizing: border-box; padding: 32px; border-radius: 12px; background: light-dark(#fff, #26282c); box-shadow: 0 4px 24px rgb(0 0 0 / 0.12);}
h1 {margin: 0; font-size: 1.4em;}
form {display: flex; flex-direction: column; gap: 12px; margin: 0;}
label {display: flex; flex-direction: column; gap: 4px; font-size: 0.9em;}
input {font: inherit; padding: 8px 10px; border: 1px solid light-dark(#c8cbd0, #4a4d53); border-radius: 6px; background: transparent;}
button {font: inherit; padding: 8px 14px; border: none; border-radius: 6px; background: #2f6fde; color: #fff; cursor: pointer;}
button:hover {background: #255bb8;}
.error {margin: 0; color: light-dark(#b3261e, #f2b8b5);}
</style>`;

/** The look of a page whose script renders everything on it. */
export const appPageStyle =
    '<style>:root {color-scheme: light dark;} html, body {margin: 0; min-height: 100%;}</style>';

/** Sends a page. `title` is escaped here, while `head` and `body` must already be safe HTML. */
export function sendHtml(
    response: ServerResponse,
    {
        title,
        head,
        body,
        status,
    }: Readonly<
        {
            title: string;
            body: string;
        } & PartialWithUndefined<{
            head: string;
            status: HttpStatus;
        }>
    >,
) {
    response.writeHead(status || HttpStatus.Ok, {
        'content-type': 'text/html; charset=utf-8',
    });
    response.end(
        `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="icon" type="image/svg+xml" href="${favicon}"><link rel="apple-touch-icon" href="${AppRoute.AppIcon}"><link rel="manifest" href="${AppRoute.Manifest}"><title>${escapeHtml(title)}</title>${head || ''}</head><body>${body}</body></html>`,
    );
}
