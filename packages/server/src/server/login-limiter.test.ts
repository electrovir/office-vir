import {assert} from '@augment-vir/assert';
import {createArray} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {mock} from 'node:test';
import {createLoginLimiter} from './login-limiter.js';

describe(createLoginLimiter.name, () => {
    it('limits an address after its failures across many names, and not after its successes', () => {
        const loginLimiter = createLoginLimiter();
        createArray(100, (index) => `name ${index}`).forEach((userName) => {
            loginLimiter.isLimitedAfterAttempt({
                userName,
                address: 'guesser',
            });
            loginLimiter.recordFailure('guesser');
            loginLimiter.isLimitedAfterAttempt({
                userName,
                address: 'household',
            });
            loginLimiter.recordSuccess(userName);
        });

        assert.deepEquals(
            {
                guesser: loginLimiter.isLimitedAfterAttempt({
                    userName: 'alice',
                    address: 'guesser',
                }),
                household: loginLimiter.isLimitedAfterAttempt({
                    userName: 'bob',
                    address: 'household',
                }),
            },
            {
                guesser: true,
                household: false,
            },
        );
    });

    it('lets a limited name try again once its window passes', () => {
        mock.timers.enable({
            apis: [
                'Date',
            ],
        });
        try {
            const loginLimiter = createLoginLimiter();
            function tryAlice() {
                return loginLimiter.isLimitedAfterAttempt({
                    userName: 'alice',
                    address: 'guesser',
                });
            }
            const attempts = createArray(11, tryAlice);
            mock.timers.tick(899_999);
            const beforeWindowEnds = tryAlice();
            mock.timers.tick(1);

            assert.deepEquals(
                {
                    attempts,
                    beforeWindowEnds,
                    afterWindowEnds: tryAlice(),
                },
                {
                    attempts: [
                        ...createArray(10, () => false),
                        true,
                    ],
                    beforeWindowEnds: true,
                    afterWindowEnds: false,
                },
            );
        } finally {
            mock.timers.reset();
        }
    });
});
