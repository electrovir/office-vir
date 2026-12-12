import {assert, assertWrap} from '@augment-vir/assert';
import {HttpStatus} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {isServingOfficeVir, officeVirServerHeader} from './is-serving.js';

describe(isServingOfficeVir.name, () => {
    it("is true only while the port serves office-vir's login page", async () => {
        const responseHeaders = {
            server: officeVirServerHeader,
        };
        const loginPage: {status: HttpStatus} = {
            status: HttpStatus.Ok,
        };
        const server = createServer((request, response) => {
            response.writeHead(
                request.url === '/login' ? loginPage.status : HttpStatus.NotFound,
                responseHeaders,
            );
            response.end();
        }).listen(0);
        await once(server, 'listening');
        const {port} = assertWrap.isObject(server.address());
        const whileServing = await isServingOfficeVir(port);
        loginPage.status = HttpStatus.NotFound;
        const whileLoginPageIsMissing = await isServingOfficeVir(port);
        loginPage.status = HttpStatus.Ok;
        responseHeaders.server = 'another server';
        const whileOtherServes = await isServingOfficeVir(port);
        server.close();
        await once(server, 'close');

        assert.deepEquals(
            {
                whileServing,
                whileLoginPageIsMissing,
                whileOtherServes,
                afterClosing: await isServingOfficeVir(port),
            },
            {
                whileServing: true,
                whileLoginPageIsMissing: false,
                whileOtherServes: false,
                afterClosing: false,
            },
        );
    });
});
