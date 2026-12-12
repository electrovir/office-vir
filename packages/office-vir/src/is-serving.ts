import {HttpStatus} from '@augment-vir/common';
import {convertDuration} from 'date-vir';
import {buildUrl} from 'url-vir';

/**
 * The `Server` response header office-vir's login page carries, which tells it from any other
 * server on the port.
 *
 * @category Internal
 */
export const officeVirServerHeader = 'office-vir';

/**
 * Whether office-vir is serving on `port` of this machine. Its login page only answers once
 * DocService is listening, which is after the server has generated its fonts.
 *
 * @category Util
 */
export async function isServingOfficeVir(port: number) {
    try {
        const response = await fetch(
            buildUrl('http://localhost', {
                port,
                pathname: '/login',
            }).href,
            {
                signal: AbortSignal.timeout(
                    convertDuration(
                        {
                            seconds: 5,
                        },
                        {
                            milliseconds: true,
                        },
                    ).milliseconds,
                ),
            },
        );
        await response.body?.cancel();
        return (
            response.status === HttpStatus.Ok &&
            response.headers.get('server') === officeVirServerHeader
        );
    } catch {
        return false;
    }
}
