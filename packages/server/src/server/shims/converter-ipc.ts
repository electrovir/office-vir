// cspell:words unacked
import {
    createUuidV4,
    DeferredPromise,
    ensureError,
    extractErrorMessage,
    type MaybePromise,
} from '@augment-vir/common';
import {EventEmitter} from 'node:events';
import {Pool} from './pg-shim.js';
import {type TaskQueueEvents, TaskQueueMemory} from './task-queue-shim.js';

/** What the FileConverter process asks the main process, which owns the database and the queue. */
export enum ConverterRequestType {
    Query = 'query',
    QueueInit = 'queue-init',
    QueueResponse = 'queue-response',
    QueueAck = 'queue-ack',
    QueueClose = 'queue-close',
}

type RequestArguments = {
    [ConverterRequestType.Query]: {
        input: Parameters<Pool['query']>[0];
        values: Parameters<Pool['query']>[1];
    };
    [ConverterRequestType.QueueInit]: undefined;
    /** The response task, as JSON. */
    [ConverterRequestType.QueueResponse]: string;
    [ConverterRequestType.QueueAck]: {
        taskId: string;
    };
    [ConverterRequestType.QueueClose]: undefined;
};

type ConverterRequest = {
    [Type in ConverterRequestType]: {
        requestId: string;
        type: Type;
        argument: RequestArguments[Type];
    };
}[ConverterRequestType];

type ConverterMessage =
    | Readonly<{
          requestId: string;
          error?: string | undefined;
          result?: unknown;
      }>
    | Readonly<{
          /** Identifies the task in a later `QueueAck` request. */
          taskId: string;
          content: string;
          redeliveredCount: number;
      }>;

/** Both `process` (in the FileConverter process) and `ChildProcess` (in the main one) fit this. */
type IpcChannel<Incoming, Outgoing> = {
    send?: ((message: Outgoing) => unknown) | undefined;
    on(event: 'message', listener: (message: Incoming) => void): unknown;
};

/**
 * Serves one FileConverter process: runs its database queries on the main process's database and
 * hands it tasks from the main process's queue. Returns a function to call when that process is
 * gone. It puts the tasks that process never acknowledged back at the front of the queue, as
 * RabbitMQ redelivers the unacknowledged tasks of a consumer that disconnects.
 */
export function serveConverterChannel(
    channel: Readonly<IpcChannel<ConverterRequest, ConverterMessage>>,
) {
    const pool = new Pool();
    const queue = new TaskQueueMemory();
    const unackedTasks = new Map<string, (isRequeued?: boolean) => void>();

    queue.on('task', (content, ack, redeliveredCount) => {
        const taskId = createUuidV4();
        unackedTasks.set(taskId, ack);
        channel.send?.({
            taskId,
            content,
            redeliveredCount,
        });
    });

    const handlers: {
        [Type in ConverterRequestType]: (argument: RequestArguments[Type]) => MaybePromise<unknown>;
    } = {
        [ConverterRequestType.Query]({input, values}) {
            return pool.query(input, values);
        },
        [ConverterRequestType.QueueInit]() {
            /** Only `isAddTaskReceive`: FileConverter's side of the queue takes tasks. */
            return queue.initPromise(false, false, true, false, false, false);
        },
        [ConverterRequestType.QueueResponse](content) {
            return queue.addResponse(JSON.parse(content));
        },
        [ConverterRequestType.QueueAck]({taskId}) {
            unackedTasks.get(taskId)?.();
            unackedTasks.delete(taskId);
        },
        [ConverterRequestType.QueueClose]() {
            return queue.close();
        },
    };

    channel.on('message', async ({requestId, type, argument}) => {
        try {
            channel.send?.({
                requestId,
                result: await (
                    handlers[type] satisfies (argument: any) => unknown as (
                        argument: unknown,
                    ) => unknown
                )(argument),
            });
        } catch (error) {
            channel.send?.({
                requestId,
                error: extractErrorMessage(error),
            });
        }
    });

    return async () => {
        await queue.close();
        unackedTasks.forEach((ack) => ack(true));
        unackedTasks.clear();
    };
}

/**
 * Builds the stand-ins for `pg` and the task queue that the FileConverter process loads in place of
 * the in-memory shims, forwarding every call over `channel` to what `serveConverterChannel` serves.
 * A task redelivered more than `maxRedeliveredCount` times is answered with an error response
 * instead of run again, as `taskqueueRabbitMQ.js` does, so a task that kills the FileConverter
 * process stops being retried.
 */
export function createConverterIpcShims(
    channel: Readonly<IpcChannel<ConverterMessage, ConverterRequest>>,
    maxRedeliveredCount: number,
) {
    const pendingRequests = new Map<string, DeferredPromise<unknown>>();
    const taskReceivers: IpcTaskQueue[] = [];

    channel.on('message', (message) => {
        if ('taskId' in message) {
            /** A function declaration below loses the narrowing of `message`. */
            const task = message;
            taskReceivers.forEach((receiver) => {
                function ack() {
                    return request(ConverterRequestType.QueueAck, {
                        taskId: task.taskId,
                    });
                }
                if (task.redeliveredCount > maxRedeliveredCount) {
                    void receiver
                        .addResponse(receiver.simulateErrorResponse(task.content))
                        .then(ack);
                } else {
                    receiver.emit('task', task.content, ack, task.redeliveredCount);
                }
            });
            return;
        }
        const pending = pendingRequests.get(message.requestId);
        pendingRequests.delete(message.requestId);
        if (message.error == undefined) {
            pending?.resolve(message.result);
        } else {
            pending?.reject(new Error(message.error));
        }
    });

    function request<Type extends ConverterRequestType>(
        type: Type,
        argument: RequestArguments[Type],
    ) {
        const requestId = createUuidV4();
        const pending = new DeferredPromise<unknown>();
        pendingRequests.set(requestId, pending);
        channel.send?.({
            requestId,
            type,
            argument,
        } satisfies {
            requestId: string;
            type: ConverterRequestType;
            argument: unknown;
        } as ConverterRequest);
        return pending.promise;
    }

    /** The part of `pg`'s `Pool` that FileConverter uses. */
    // eslint-disable-next-line unicorn/prefer-event-target -- `pg`'s Pool is an EventEmitter and Euro-Office subscribes with `.on`.
    class IpcPool extends EventEmitter {
        public query(
            ...[
                input,
                values,
            ]: Parameters<Pool['query']>
        ) {
            return request(ConverterRequestType.Query, {
                input,
                values,
            });
        }
        public end() {
            return Promise.resolve();
        }
    }

    /** The part of `taskqueueRabbitMQ.js`'s queue that FileConverter uses. */
    // eslint-disable-next-line unicorn/prefer-event-target -- Euro-Office subscribes with `.on` and calls `.emit`, as taskqueueRabbitMQ.js does.
    class IpcTaskQueue extends EventEmitter<TaskQueueEvents> {
        /** `simulateErrorResponse` builds the response of a task that will not be run. */
        constructor(public readonly simulateErrorResponse: (content: string) => object) {
            super();
        }
        // eslint-disable-next-line @virmator/prefer-params-object -- The signature matches taskqueueRabbitMQ.js, which Euro-Office calls positionally.
        public init(
            _isAddTask: boolean,
            _isAddResponse: boolean,
            _isAddTaskReceive: boolean,
            _isAddResponseReceive: boolean,
            _isEmitDead: boolean,
            _isAddDelayed: boolean,
            callback: ((error: Error | null) => void) | undefined,
        ) {
            taskReceivers.push(this);
            request(ConverterRequestType.QueueInit, undefined).then(
                () => callback?.(null),
                (error: unknown) => callback?.(ensureError(error)),
            );
        }
        public addResponse(task: Readonly<object>) {
            return request(ConverterRequestType.QueueResponse, JSON.stringify(task));
        }
        /**
         * Resolves once the main process has handled every earlier request, so a caller can exit
         * afterward without losing a response it just sent.
         */
        public closeOrWait() {
            return request(ConverterRequestType.QueueClose, undefined);
        }
    }

    return {
        Pool: IpcPool,
        TaskQueue: IpcTaskQueue,
    };
}
