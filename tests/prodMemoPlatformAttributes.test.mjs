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
