import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../src/content/platform/common/alphaRowOverlay.js', import.meta.url), 'utf8');
const detailSource = await readFile(new URL('../src/content/platform/prodmemo/prodmemo.js', import.meta.url), 'utf8');

function createRow(alphaId) {
    const name = { textContent: `old-${alphaId}` };
    const swatch = { style: { backgroundColor: 'gray' } };
    const row = {
        dataset: { wqpRowId: alphaId },
        children: [swatch],
        querySelector(selector) {
            if (selector === '.alpha-id-cell__value') return { textContent: alphaId };
            if (selector === '.alphas-list-table__cell-content--name > div') return name;
            if (selector === ':scope > div') return swatch;
            return null;
        },
    };
    return { row, name, swatch };
}

test('list-page attribute updates change only the matching row name and color swatch', () => {
    const first = createRow('alpha-1');
    const second = createRow('alpha-2');
    const listeners = new Map();
    const rows = [first.row, second.row];
    const document = {
        body: {},
        querySelectorAll(selector) {
            return selector === '.rt-tr-group' || selector === '[data-wqp-row-id]' ? rows : [];
        },
        addEventListener() {},
    };
    const window = {
        location: { pathname: '/alphas/submitted' },
        __wqp_alpha_checks: new Map([['alpha-1', {}], ['alpha-2', {}]]),
        history: { pushState() {}, replaceState() {} },
        addEventListener(type, listener) {
            const registered = listeners.get(type) || [];
            registered.push(listener);
            listeners.set(type, registered);
        },
        removeEventListener() {},
    };
    const context = vm.createContext({
        window,
        document,
        MutationObserver: class { observe() {} disconnect() {} },
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        console,
    });

    vm.runInContext(source, context);
    for (const listener of listeners.get('message') || []) {
        listener({
            source: window,
            data: {
                type: 'WQP_PRODMEMO_ALPHA_ATTRIBUTES_UPDATED',
                alphaId: 'alpha-1',
                attributes: { name: 'PC0.7123', color: 'RED' },
            },
        });
    }

    assert.equal(first.name.textContent, 'PC0.7123');
    assert.equal(first.swatch.style.background, 'rgb(224, 81, 83)');
    assert.equal(second.name.textContent, 'old-alpha-2');
    assert.equal(second.swatch.style.background, undefined);
    for (const [color, expected] of [
        ['YELLO', 'rgb(252, 247, 95)'],
        ['YELLOW', 'rgb(252, 247, 95)'],
        ['GREEN', 'rgb(143, 190, 86)'],
        ['BLUE', 'rgb(106, 159, 213)'],
        ['PURPLE', 'rgb(183, 122, 200)'],
    ]) {
        for (const listener of listeners.get('message') || []) {
            listener({
                source: window,
                data: {
                    type: 'WQP_PRODMEMO_ALPHA_ATTRIBUTES_UPDATED',
                    alphaId: 'alpha-1',
                    attributes: { name: 'PC0.7123', color },
                },
            });
        }
        assert.equal(first.swatch.style.background, expected, color);
    }
});

async function runAttributeUpdate(pathname, panelHref) {
    const listeners = new Map();
    const messages = [];
    let headerText = 'Old name';
    let headerWrites = 0;
    let inputEvents = 0;
    let classChanges = 0;
    let colorClicks = 0;
    const header = {};
    Object.defineProperty(header, 'textContent', {
        get() { return headerText; },
        set(value) {
            if (value !== headerText) {
                headerText = value;
                headerWrites += 1;
            }
        },
    });
    const nameInput = {
        value: 'Old name',
        dispatchEvent(event) {
            assert.equal(event.type, 'input');
            assert.equal(event.bubbles, true);
            inputEvents += 1;
        },
    };
    const colorItems = ['NONE', 'GREEN', 'BLUE', 'YELLOW', 'RED'].map((color) => {
        const classes = new Set(['color-properties__item', `color-properties__item--${color}`]);
        if (color === 'NONE') classes.add('color-properties__item--active');
        const item = {
            classList: {
                contains(value) { return classes.has(value); },
                add(value) {
                    if (!classes.has(value)) {
                        classes.add(value);
                        classChanges += 1;
                    }
                },
                remove(value) {
                    if (classes.delete(value)) classChanges += 1;
                },
            },
            classes,
        };
        item.click = () => {
            colorClicks += 1;
            colorItems.forEach((candidate) => {
                if (candidate !== item && candidate.classes.delete('color-properties__item--active')) {
                    classChanges += 1;
                }
            });
            if (!classes.has('color-properties__item--active')) {
                classes.add('color-properties__item--active');
                classChanges += 1;
            }
        };
        return item;
    });
    const anchor = { insertAdjacentElement() {} };
    const detailPanel = {
        querySelector(selector) {
            return selector === 'a.alphas-details-content__link-lg[href]' ? { href: panelHref } : null;
        },
    };
    const document = {
        querySelector(selector) {
            if (selector === '.alphas-details--active') return detailPanel;
            if (selector === '.alpha__header-title') return header;
            if (selector === 'input[name="name"]') return nameInput;
            if (selector === '#alphas-correlation .correlation__title') return anchor;
            return null;
        },
        querySelectorAll(selector) {
            return selector === '.color-properties__item' ? colorItems : [];
        },
        getElementById() { return null; },
        createElement() {
            return { dataset: {}, closest() { return null; }, querySelector() { return null; }, remove() {} };
        },
    };
    const window = {
        location: {
            pathname,
            origin: 'https://platform.worldquantbrain.com',
            href: new URL(pathname, 'https://platform.worldquantbrain.com').href,
        },
        addEventListener(type, listener) {
            const registered = listeners.get(type) || [];
            registered.push(listener);
            listeners.set(type, registered);
        },
        postMessage(message) { messages.push(message); },
    };
    const context = vm.createContext({
        window,
        document,
        location: window.location,
        Event,
        URL,
        localStorage: { setItem() {} },
        chrome: {
            runtime: {
                id: 'test-extension',
                sendMessage(message, callback) {
                    if (message.action === 'SAVE_PLATFORM_CORR') {
                        callback({ ok: true, data: { alphaAttributes: { name: 'PC0.7123', color: 'RED' } } });
                    } else {
                        callback({ ok: true, data: { memoData: {}, count: 0 } });
                    }
                },
                onMessage: { addListener() {} },
            },
            storage: { onChanged: { addListener() {} } },
        },
        MutationObserver: class { observe() {} },
        setTimeout() { return 1; },
        clearTimeout() {},
        setInterval() { return 1; },
        console: { log() {} },
    });

    vm.runInContext(detailSource, context);
    for (const listener of listeners.get('message') || []) {
        const event = {
            source: window,
            data: {
                type: 'WQP_PRODMEMO_PLATFORM_CORR',
                alphaId: 'alpha-1',
                corrType: 'PROD',
                data: [],
            },
        };
        listener(event);
        listener(event);
    }
    await new Promise((resolve) => setImmediate(resolve));

    return { header, nameInput, inputEvents, colorClicks, colorItems, headerWrites, classChanges, messages };
}

function assertAlphaDetailsUpdated(result) {
    assert.equal(result.header.textContent, 'PC0.7123');
    assert.equal(result.nameInput.value, 'PC0.7123');
    assert.equal(result.inputEvents, 1);
    assert.equal(result.colorClicks, 1);
    assert.equal(result.colorItems.find((item) => item.classList.contains('color-properties__item--RED'))
        .classList.contains('color-properties__item--active'), true);
    assert.equal(result.colorItems.find((item) => item.classList.contains('color-properties__item--NONE'))
        .classList.contains('color-properties__item--active'), false);
    assert.equal(result.headerWrites, 1);
    assert.equal(result.classChanges, 2);
}

test('detail-page attribute updates replace the title and activate the matching color item', async () => {
    const result = await runAttributeUpdate('/alpha/alpha-1', '');
    assertAlphaDetailsUpdated(result);
});

test('list-page attribute updates also sync the open Alpha detail controls', async () => {
    const result = await runAttributeUpdate(
        '/alphas/submitted',
        'https://platform.worldquantbrain.com/alpha/alpha-1',
    );
    assertAlphaDetailsUpdated(result);
    assert.ok(result.messages.some((message) => message.type === 'WQP_PRODMEMO_ALPHA_ATTRIBUTES_UPDATED'));
});
