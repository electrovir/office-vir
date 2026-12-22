import {findPathSpelling} from './path-key.js';

/**
 * A `Map` from paths that finds an entry by any letter case of its path, and keeps the last one
 * set.
 */
export class PathMap<Value> extends Map<string, Value> {
    protected findKey(path: string) {
        return (
            findPathSpelling({
                path,
                paths: [...this.keys()],
            }) || path
        );
    }

    public override get(path: string) {
        return super.get(this.findKey(path));
    }

    public override has(path: string) {
        return super.has(this.findKey(path));
    }

    public override delete(path: string) {
        return super.delete(this.findKey(path));
    }

    public override set(path: string, value: Value) {
        this.delete(path);
        return super.set(path, value);
    }
}
