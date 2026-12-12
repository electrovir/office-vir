import {EventEmitter} from 'node:events';
import {queueVisibilityTimeout} from '../euro-office-config.js';

/**
 * Euro-Office's own task class. Its visibility timeout tells FileConverter how long a conversion
 * may run.
 */
type Task = {
    setVisibilityTimeout(seconds: number): void;
};

type QueuedTask = {
    content: string;
    priority: number;
    /** How many times a receiver got the task and gave it back. */
    redeliveredCount: number;
};

/** How many conversions one FileConverter receiver runs at once, as RabbitMQ's prefetch count. */
const taskPrefetch = 4;

/**
 * The events a task queue emits, as `taskqueueRabbitMQ.js` does. A task also carries its
 * `redeliveredCount`, which RabbitMQ keeps in a message header.
 */
export type TaskQueueEvents = Record<
    'response' | 'dead',
    [
        content: string,
        ack: (isRequeued?: boolean) => void,
    ]
> & {
    task: [
        content: string,
        ack: (isRequeued?: boolean) => void,
        redeliveredCount: number,
    ];
};

const hub: {
    tasks: QueuedTask[];
    taskReceivers: TaskQueueMemory[];
    responseReceivers: TaskQueueMemory[];
    deadReceivers: TaskQueueMemory[];
    responseCount: number;
} = {
    tasks: [],
    taskReceivers: [],
    responseReceivers: [],
    deadReceivers: [],
    responseCount: 0,
};

function dispatchTasks() {
    const receiver = hub.taskReceivers.find((queue) => queue.inFlight < taskPrefetch);
    const task = receiver ? hub.tasks.shift() : undefined;
    if (!receiver || !task) {
        return;
    }
    receiver.inFlight++;
    const ack = createOnce((isRequeued?: boolean) => {
        receiver.inFlight--;
        if (isRequeued) {
            hub.tasks.unshift({
                ...task,
                redeliveredCount: task.redeliveredCount + 1,
            });
        }
        setImmediate(dispatchTasks);
    });
    setImmediate(() => {
        /** A receiver that closed since the task was picked would never run or return it. */
        if (hub.taskReceivers.includes(receiver)) {
            receiver.emit('task', task.content, ack, task.redeliveredCount);
        } else {
            ack();
            hub.tasks.unshift(task);
        }
    });
    dispatchTasks();
}

function deliverDead(content: string) {
    const receiver = hub.deadReceivers[0];
    if (!receiver) {
        return;
    }
    setImmediate(() => receiver.emit('dead', content, () => {}));
}

/** The returned function runs `callback` on its first call only. */
function createOnce(callback: (isRequeued?: boolean) => void) {
    const state = {
        isCalled: false,
    };
    return (isRequeued?: boolean) => {
        if (!state.isCalled) {
            state.isCalled = true;
            callback(isRequeued);
        }
    };
}

/**
 * In-process replacement for Euro-Office's `Common/sources/taskqueueRabbitMQ.js`. Every instance
 * shares one queue, so DocService and FileConverter in this process talk through it. A task's `ack`
 * takes `true` to put the task back at the front of the queue instead, as RabbitMQ redelivers the
 * unacknowledged tasks of a consumer that disconnects.
 */
// eslint-disable-next-line unicorn/prefer-event-target -- Euro-Office subscribes with `.on` and calls `.emit`, as taskqueueRabbitMQ.js does.
export class TaskQueueMemory extends EventEmitter<TaskQueueEvents> {
    public inFlight = 0;

    // eslint-disable-next-line @virmator/prefer-params-object -- The signature matches taskqueueRabbitMQ.js, which Euro-Office calls positionally.
    public init(
        _isAddTask: boolean,
        _isAddResponse: boolean,
        isAddTaskReceive: boolean,
        isAddResponseReceive: boolean,
        isEmitDead: boolean,
        _isAddDelayed: boolean,
        callback: ((error: Error | null) => void) | undefined,
    ) {
        if (isAddTaskReceive) {
            hub.taskReceivers.push(this);
        }
        if (isAddResponseReceive) {
            hub.responseReceivers.push(this);
        }
        if (isEmitDead) {
            hub.deadReceivers.push(this);
        }
        setImmediate(() => {
            dispatchTasks();
            callback?.(null);
        });
    }
    // eslint-disable-next-line @virmator/prefer-params-object -- The signature matches taskqueueRabbitMQ.js, which Euro-Office calls positionally.
    public initPromise(
        isAddTask: boolean,
        isAddResponse: boolean,
        isAddTaskReceive: boolean,
        isAddResponseReceive: boolean,
        isEmitDead: boolean,
        isAddDelayed: boolean,
    ) {
        return new Promise<void>((resolve) => {
            this.init(
                isAddTask,
                isAddResponse,
                isAddTaskReceive,
                isAddResponseReceive,
                isEmitDead,
                isAddDelayed,
                () => resolve(),
            );
        });
    }
    public addTask(task: Readonly<Task>, priority: number | undefined) {
        task.setVisibilityTimeout(queueVisibilityTimeout.seconds);
        const queued: QueuedTask = {
            content: JSON.stringify(task),
            priority: priority ?? 0,
            redeliveredCount: 0,
        };
        const index = hub.tasks.findIndex((other) => other.priority < queued.priority);
        hub.tasks.splice(index < 0 ? hub.tasks.length : index, 0, queued);
        setImmediate(dispatchTasks);
        return Promise.resolve();
    }
    public addResponse(task: Readonly<object>) {
        const receiver = hub.responseReceivers[hub.responseCount % hub.responseReceivers.length];
        hub.responseCount++;
        if (receiver) {
            const content = JSON.stringify(task);
            setImmediate(() => receiver.emit('response', content, () => {}));
        }
        return Promise.resolve();
    }
    /** `ttl` is in milliseconds, as Euro-Office passes it. */
    public addDelayed(task: Readonly<Task>, ttl: number) {
        const content = JSON.stringify(task);
        setTimeout(() => deliverDead(content), ttl);
        return Promise.resolve();
    }
    public close() {
        hub.taskReceivers = hub.taskReceivers.filter((queue) => queue !== this);
        hub.responseReceivers = hub.responseReceivers.filter((queue) => queue !== this);
        hub.deadReceivers = hub.deadReceivers.filter((queue) => queue !== this);
        return Promise.resolve();
    }
    public closeOrWait() {
        return this.close();
    }
    public healthCheck() {
        return Promise.resolve(true);
    }
}
