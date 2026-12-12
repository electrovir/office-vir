import {assert, waitUntil} from '@augment-vir/assert';
import {wait} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {TaskQueueMemory} from './task-queue-shim.js';

function createTask(name: string) {
    return {
        name,
        setVisibilityTimeout() {},
    };
}

describe(TaskQueueMemory.name, () => {
    it('hands out the highest priority tasks first, a few at a time', async () => {
        const sender = new TaskQueueMemory();
        await Promise.all(
            [
                'a',
                'b',
                'c',
                'd',
            ].map((name) => sender.addTask(createTask(name), 0)),
        );
        await sender.addTask(createTask('urgent'), 1);

        const receiver = new TaskQueueMemory();
        const received: {
            name: string;
            ack: () => void;
        }[] = [];
        receiver.on('task', (content: string, ack: () => void) => {
            received.push({
                name: (JSON.parse(content) as {name: string}).name,
                ack,
            });
        });
        await receiver.initPromise(false, false, true, false, false, false);
        await waitUntil.isTrue(() => received.length > 3, {
            interval: {
                milliseconds: 5,
            },
            timeout: {
                seconds: 5,
            },
        });
        await wait({
            milliseconds: 10,
        });
        const beforeAck = received.map(({name}) => name);
        received[0]?.ack();
        received[0]?.ack();
        await waitUntil.isTrue(() => received.length > 4, {
            interval: {
                milliseconds: 5,
            },
            timeout: {
                seconds: 5,
            },
        });
        await receiver.close();

        assert.deepEquals(
            {
                beforeAck,
                afterAck: received.map(({name}) => name),
            },
            {
                beforeAck: [
                    'urgent',
                    'a',
                    'b',
                    'c',
                ],
                afterAck: [
                    'urgent',
                    'a',
                    'b',
                    'c',
                    'd',
                ],
            },
        );
    });
    it('takes turns between response receivers', async () => {
        const receivers = [
            new TaskQueueMemory(),
            new TaskQueueMemory(),
        ];
        const received: {
            receiverIndex: number;
            content: string;
        }[] = [];
        await Promise.all(
            receivers.map(async (receiver, receiverIndex) => {
                receiver.on('response', (content: string) => {
                    received.push({
                        receiverIndex,
                        content,
                    });
                });
                await receiver.initPromise(false, false, false, true, false, false);
            }),
        );
        const sender = new TaskQueueMemory();

        await sender.addResponse(createTask('first'));
        await sender.addResponse(createTask('second'));
        await wait({
            milliseconds: 10,
        });
        await Promise.all(receivers.map(async (receiver) => await receiver.close()));

        assert.deepEquals(
            {
                receiverIndexes: received.map(({receiverIndex}) => receiverIndex).toSorted(),
                contents: received.map(({content}) => content),
            },
            {
                receiverIndexes: [
                    0,
                    1,
                ],
                contents: [
                    JSON.stringify(createTask('first')),
                    JSON.stringify(createTask('second')),
                ],
            },
        );
    });
    it('delivers a delayed task to the dead letter receiver once its delay passes', async () => {
        const receiver = new TaskQueueMemory();
        const received: string[] = [];
        receiver.on('dead', (content: string) => {
            received.push(content);
        });
        await receiver.initPromise(false, false, false, false, true, false);

        await receiver.addDelayed(createTask('later'), 300);
        await wait({
            milliseconds: 10,
        });
        const beforeDelay = [...received];
        await waitUntil.isTrue(() => received.length > 0, {
            interval: {
                milliseconds: 25,
            },
            timeout: {
                seconds: 5,
            },
        });
        await receiver.close();

        assert.deepEquals(
            {
                beforeDelay,
                afterDelay: received,
            },
            {
                beforeDelay: [],
                afterDelay: [
                    JSON.stringify(createTask('later')),
                ],
            },
        );
    });
});
