import {assert} from '@augment-vir/assert';
import {it} from '@augment-vir/test';

it('loads the public package entry point', async () => {
    assert.isDefined(await import('./index.js'));
});
