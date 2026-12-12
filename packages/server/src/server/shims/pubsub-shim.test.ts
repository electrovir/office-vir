import {assert} from '@augment-vir/assert';
import {wait} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {PubsubMemory} from './pubsub-shim.js';

describe(PubsubMemory.name, () => {
    it('sends each message to every open subscriber, the publisher included', async () => {
        const subscribers = [
            new PubsubMemory(),
            new PubsubMemory(),
        ] as const;
        const received: string[] = [];
        await Promise.all(
            subscribers.map(async (subscriber, index) => {
                subscriber.on('message', (message: string) => {
                    received.push(`${index} ${message}`);
                });
                await subscriber.initPromise();
            }),
        );

        await subscribers[0].publish('first');
        await wait({
            milliseconds: 10,
        });
        await subscribers[1].close();
        await subscribers[0].publish(Buffer.from('second'));
        await wait({
            milliseconds: 10,
        });
        await subscribers[0].close();

        assert.deepEquals(received.toSorted(), [
            '0 first',
            '0 second',
            '1 first',
        ]);
    });
});
