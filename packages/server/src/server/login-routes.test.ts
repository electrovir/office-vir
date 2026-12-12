import {assert} from '@augment-vir/assert';
import {HttpMethod, HttpStatus} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {isServingOfficeVir} from 'office-vir';
import {parseUrl} from 'url-vir';
import {AppRoute} from './app-route.js';
import {buildRouteUrl, withTestServer} from './test-server.mock.js';

describe('login form', () => {
    it('keeps the destination when retrying a login with missing credentials', async () => {
        await withTestServer(async (testServer) => {
            const url = buildRouteUrl({
                testServer,
                route: AppRoute.Login,
                search: {
                    next: '/documents/?folder=drafts',
                },
            });
            const form = await fetch(url);
            const refused = await fetch(url, {
                method: HttpMethod.Post,
                body: '',
            });
            const action = `action="${AppRoute.Login}${parseUrl(url).search}"`;
            assert.strictEquals(form.status, HttpStatus.Ok);
            assert.isTrue((await form.text()).includes(action));
            assert.strictEquals(refused.status, HttpStatus.Unauthorized);
            assert.isTrue((await refused.text()).includes(action));
            assert.isLengthExactly(refused.headers.getSetCookie(), 0);
        });
    });

    it('answers the `npx office-vir` check for a running server', async () => {
        await withTestServer(async (testServer) => {
            assert.isTrue(await isServingOfficeVir(Number(parseUrl(testServer.origin).port)));
        });
    });
});
