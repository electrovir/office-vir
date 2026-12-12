import {assert} from '@augment-vir/assert';
import {HttpStatus} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {AppRoute} from './app-route.js';
import {buildRouteUrl, withTestServer} from './test-server.mock.js';

describe('aboutRoutes', () => {
    it('shows the legal notices, license, and source link without a session', async () => {
        await withTestServer(async (testServer) => {
            const [
                about,
                license,
                notice,
            ] = await Promise.all(
                [
                    AppRoute.About,
                    AppRoute.License,
                    AppRoute.Notice,
                ].map(async (route) => {
                    const response = await fetch(
                        buildRouteUrl({
                            testServer,
                            route,
                        }),
                    );
                    assert.strictEquals(response.status, HttpStatus.Ok);
                    return await response.text();
                }),
            );
            assert.deepEquals(
                [
                    about?.includes('Ascensio System SIA'),
                    about?.includes('https://github.com/electrovir/office-vir'),
                    license?.includes('GNU AFFERO GENERAL PUBLIC LICENSE'),
                    notice?.includes('modified versions of Euro-Office'),
                ],
                [
                    true,
                    true,
                    true,
                    true,
                ],
            );
        });
    });
});
