import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { PROD_MEMO_STORES } from '../src/background/services/prodMemoDb.js';

const source = await readFile(new URL('../src/background/services/prodMemoService.js', import.meta.url), 'utf8');
const serviceCode = source
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*/gm, '')
    .replace(/^export\s+/gm, '');

test('a saved platform Corr waits for the Alpha attribute patch and caches its returned attributes', async () => {
    const calls = [];
    const context = vm.createContext({
        PROD_MEMO_STORES,
        fetch: async (url, options) => {
            calls.push({ url, options });
            return { ok: true };
        },
        console,
    });
    vm.runInContext(`${serviceCode}\nglobalThis.saveCorr = savePlatformCorrelation;`, context);
    context.ensureLegacyMigration = async () => {};
    context.savePlatformRecord = async () => ({ alphaId: 'alpha-1', prod: { max: 0.42 } });
    context.getRecord = async (store, alphaId) => {
        assert.equal(store, PROD_MEMO_STORES.alphas);
        assert.equal(alphaId, 'alpha-1');
        return { id: alphaId, type: 'REGULAR' };
    };
    context.putRecord = async (store, record) => calls.push({ store, record });
    context.bumpRevision = async (reason) => calls.push({ reason });

    const result = await context.saveCorr('alpha-1', 'PROD', [{ correlation: 0.42 }]);

    assert.deepEqual(JSON.parse(JSON.stringify(result.alphaAttributes)), { name: 'PC0.4200', color: 'GREEN' });
    assert.equal(calls[0].options.method, 'PATCH');
    assert.deepEqual(calls[0].options.body, JSON.stringify(result.alphaAttributes));
    assert.deepEqual(JSON.parse(JSON.stringify(calls[1].record)), {
        id: 'alpha-1', type: 'REGULAR', name: 'PC0.4200', color: 'GREEN',
    });
    assert.equal(calls[2].reason, 'alpha-attributes');
});

function makeCorrContext(fetchImpl, alphaRecord) {
    const calls = [];
    const context = vm.createContext({
        PROD_MEMO_STORES,
        fetch: async (url, options) => {
            calls.push({ url, options });
            return fetchImpl(url, options);
        },
        console,
        alphaGroupKey: () => '',
    });
    vm.runInContext(`${serviceCode}\nglobalThis.saveCorr = savePlatformCorrelation;`, context);
    context.ensureLegacyMigration = async () => {};
    context.savePlatformRecord = async () => ({ alphaId: 'child-1', prod: { max: 0.7123 } });
    context.getRecord = async (store, alphaId) => {
        if (alphaId === 'child-1') return alphaRecord;
        if (alphaId === (alphaRecord?.parent?.id || alphaRecord?.parent)) {
            return { id: alphaId, type: 'REGULAR' };
        }
        return undefined;
    };
    context.putRecord = async (store, record) => calls.push({ store, record });
    context.bumpRevision = async (reason) => calls.push({ reason });
    return { context, calls };
}

test('an RA_CHILD alpha patches its RA_PARENT id taken from the parent attribute', async () => {
    const { context, calls } = makeCorrContext(
        () => ({ ok: true }),
        { id: 'child-1', type: 'RA_CHILD', parent: 'parent-9' },
    );

    const result = await context.saveCorr('child-1', 'PROD', [{ correlation: 0.7123 }]);

    assert.equal(result.alphaAttributeTargetId, 'parent-9');
    assert.deepEqual(JSON.parse(JSON.stringify(result.alphaAttributes)), { name: 'PC0.7123', color: 'RED' });
    const patch = calls.find((call) => call.options?.method === 'PATCH');
    assert.match(patch.url, /\/alphas\/parent-9$/);
    assert.equal(JSON.parse(patch.options.body).name, 'PC0.7123');
    const cached = calls.find((call) => call.record?.name === 'PC0.7123');
    assert.equal(cached.record.id, 'parent-9');
    assert.ok(!calls.some((call) => call.options?.method === 'PATCH' && /\/alphas\/child-1$/.test(call.url)));
});

test('an RA_CHILD alpha also accepts an object-shaped parent attribute', async () => {
    const { context, calls } = makeCorrContext(
        () => ({ ok: true }),
        { id: 'child-1', type: 'RA_CHILD', parent: { id: 'parent-obj' } },
    );

    const result = await context.saveCorr('child-1', 'PROD', [{ correlation: 0.7123 }]);

    assert.equal(result.alphaAttributeTargetId, 'parent-obj');
    const patch = calls.find((call) => call.options?.method === 'PATCH');
    assert.match(patch.url, /\/alphas\/parent-obj$/);
});

test('an RA_CHILD alpha falls back to a detail lookup when the alpha is not synced yet', async () => {
    const { context, calls } = makeCorrContext(
        (url, options) => (options?.method === 'PATCH'
            ? { ok: true }
            : { ok: true, json: async () => ({ id: 'child-1', type: 'RA_CHILD', parent: 'parent-late' }) }),
        undefined,
    );

    const result = await context.saveCorr('child-1', 'PROD', [{ correlation: 0.7123 }]);

    assert.equal(result.alphaAttributeTargetId, 'parent-late');
    const patch = calls.find((call) => call.options?.method === 'PATCH');
    assert.match(patch.url, /\/alphas\/parent-late$/);
    assert.equal(calls.filter((call) => call.options?.method === 'PATCH').length, 1);
});
