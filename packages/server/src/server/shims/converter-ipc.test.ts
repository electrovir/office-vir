// cspell:words acks
import {assert, waitUntil} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {PGlite} from '@electric-sql/pglite';
import {EventEmitter} from 'node:events';
import {createConverterIpcShims, serveConverterChannel} from './converter-ipc.js';
import {connectPgShim} from './pg-shim.js';
import {TaskQueueMemory} from './task-queue-shim.js';

/** Two ends of an IPC channel, in one process. */
function createChannelPair() {
    // eslint-disable-next-line unicorn/prefer-event-target -- Node's IPC channels are EventEmitters.
    const parentSide = new EventEmitter();
    // eslint-disable-next-line unicorn/prefer-event-target -- Node's IPC channels are EventEmitters.
    const childSide = new EventEmitter();
    return {
        parent: {
            on: parentSide.on.bind(parentSide),
            send(message: unknown) {
                setImmediate(() => childSide.emit('message', message));
            },
        },
        child: {
            on: childSide.on.bind(childSide),
            send(message: unknown) {
                setImmediate(() => parentSide.emit('message', message));
            },
        },
    } as never as {
        parent: Parameters<typeof serveConverterChannel>[0];
        child: Parameters<typeof createConverterIpcShims>[0];
    };
}

async function startConverter() {
    const channels = createChannelPair();
    const stopServing = serveConverterChannel(channels.parent);
    const shims = createConverterIpcShims(channels.child, 1);
    const converterQueue = new shims.TaskQueue((content) => {
        return {
            failed: (JSON.parse(content) as {name: string}).name,
        };
    });
    const received: string[] = [];
    const acks: (() => unknown)[] = [];
    converterQueue.on('task', (content: string, ack: () => unknown) => {
        received.push(content);
        acks.push(ack);
    });
    await new Promise<void>((resolve) => {
        converterQueue.init(true, true, true, false, false, false, () => resolve());
    });
    return {
        shims,
        converterQueue,
        received,
        acks,
        stopServing,
    };
}

async function waitForDelivery(isDelivered: () => boolean) {
    await waitUntil.isTrue(
        isDelivered,
        {
            interval: {
                milliseconds: 5,
            },
            timeout: {
                seconds: 5,
            },
        },
        'The queue never delivered.',
    );
}

describe(serveConverterChannel.name, () => {
    it('runs queries on the main database', async () => {
        const database = new PGlite();
        await database.waitReady;
        connectPgShim(database);
        const {shims, stopServing} = await startConverter();

        const result = (await new shims.Pool().query('SELECT 7 AS seven')) as {
            rows: unknown[];
        };
        await stopServing();
        await database.close();

        assert.deepEquals(result.rows, [
            {
                seven: 7,
            },
        ]);
    });

    it('delivers queued tasks, takes responses, and redelivers unacknowledged tasks', async () => {
        const mainQueue = new TaskQueueMemory();
        const responses: string[] = [];
        const responseReceiver = new TaskQueueMemory();
        responseReceiver.on('response', (content: string) => responses.push(content));
        await responseReceiver.initPromise(false, false, false, true, false, false);

        const first = await startConverter();
        await Promise.all(
            [
                'one',
                'two',
            ].map((name) => {
                return mainQueue.addTask(
                    {
                        name,
                        setVisibilityTimeout() {},
                    } as never,
                    0,
                );
            }),
        );
        await waitForDelivery(() => first.received.length >= 1);
        await first.converterQueue.addResponse({
            answer: 1,
        });
        await first.acks[0]?.();
        await waitForDelivery(() => first.received.length >= 2 && responses.length >= 1);
        const firstReceived = first.received.map(
            (content) => (JSON.parse(content) as {name: string}).name,
        );

        /** The converter process dies with "two" unacknowledged. */
        await first.stopServing();
        const second = await startConverter();
        await waitForDelivery(() => second.received.length >= 1);
        const secondReceived = second.received.map(
            (content) => (JSON.parse(content) as {name: string}).name,
        );
        await second.acks[0]?.();
        await second.stopServing();

        assert.deepEquals(
            {
                firstReceived,
                secondReceived,
                responses,
            },
            {
                firstReceived: [
                    'one',
                    'two',
                ],
                secondReceived: ['two'],
                responses: ['{"answer":1}'],
            },
        );
        await responseReceiver.close();
    });

    it('answers a task with an error once it was redelivered too many times', async () => {
        const mainQueue = new TaskQueueMemory();
        const responses: string[] = [];
        const responseReceiver = new TaskQueueMemory();
        responseReceiver.on('response', (content: string) => responses.push(content));
        await responseReceiver.initPromise(false, false, false, true, false, false);
        await mainQueue.addTask(
            {
                name: 'crasher',
                setVisibilityTimeout() {},
            } as never,
            0,
        );

        /** Two converter processes in a row die with the task unacknowledged. */
        const first = await startConverter();
        await waitForDelivery(() => first.received.length >= 1);
        await first.stopServing();
        const second = await startConverter();
        await waitForDelivery(() => second.received.length >= 1);
        await second.stopServing();

        const third = await startConverter();
        await waitForDelivery(() => responses.length >= 1);
        await mainQueue.addTask(
            {
                name: 'next',
                setVisibilityTimeout() {},
            } as never,
            0,
        );
        await waitForDelivery(() => third.received.length >= 1);
        await third.acks[0]?.();
        await third.stopServing();
        const fourth = await startConverter();
        await mainQueue.addTask(
            {
                name: 'last',
                setVisibilityTimeout() {},
            } as never,
            0,
        );
        await waitForDelivery(() => fourth.received.length >= 1);
        await fourth.acks[0]?.();
        await fourth.stopServing();
        await responseReceiver.close();

        assert.deepEquals(
            {
                responses,
                thirdReceived: third.received.map(
                    (content) => (JSON.parse(content) as {name: string}).name,
                ),
                fourthReceived: fourth.received.map(
                    (content) => (JSON.parse(content) as {name: string}).name,
                ),
            },
            {
                responses: ['{"failed":"crasher"}'],
                thirdReceived: ['next'],
                fourthReceived: ['last'],
            },
        );
    });
});
