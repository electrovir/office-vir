import {assert} from '@augment-vir/assert';
import {HttpStatus} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {AppRoute} from './app-route.js';
import {ImageContentType} from './document-formats.js';
import {buildRouteUrl, withTestServer} from './test-server.mock.js';

describe('appIconRoutes', () => {
    it('serves the manifest and the icon it names without a session', async () => {
        await withTestServer(async (testServer) => {
            const manifest = await fetch(
                buildRouteUrl({
                    testServer,
                    route: AppRoute.Manifest,
                }),
            );
            const iconSource: unknown = (await manifest.json()).icons[0].src;
            assert.isString(iconSource);
            const icon = await fetch(new URL(iconSource, manifest.url));
            assert.deepEquals(
                [
                    manifest.status,
                    icon.status,
                    icon.headers.get('content-type'),
                    (await icon.arrayBuffer()).byteLength > 0,
                ],
                [
                    HttpStatus.Ok,
                    HttpStatus.Ok,
                    ImageContentType.Png,
                    true,
                ],
            );
        });
    });
});
