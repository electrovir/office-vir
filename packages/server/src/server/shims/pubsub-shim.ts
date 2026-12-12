// cspell:word fanout
import {EventEmitter} from 'node:events';

const subscribers = new Set<PubsubMemory>();

/**
 * In-process replacement for Euro-Office's `DocService/sources/pubsubRabbitMQ.js`. Like its
 * RabbitMQ fanout exchange, every subscriber gets each message, the publisher included.
 */
// eslint-disable-next-line unicorn/prefer-event-target -- Euro-Office subscribes with `.on` and calls `.emit`, as pubsubRabbitMQ.js does.
export class PubsubMemory extends EventEmitter<{message: [text: string]}> {
    public init(callback: ((error: Error | null) => void) | undefined) {
        subscribers.add(this);
        setImmediate(() => callback?.(null));
    }
    public initPromise() {
        return new Promise<void>((resolve) => {
            this.init(() => resolve());
        });
    }
    public publish(message: Readonly<Buffer> | string) {
        const text = message.toString();
        subscribers.forEach((subscriber) => {
            setImmediate(() => subscriber.emit('message', text));
        });
        return Promise.resolve();
    }
    public close() {
        subscribers.delete(this);
        return Promise.resolve();
    }
    public healthCheck() {
        return Promise.resolve(true);
    }
}
