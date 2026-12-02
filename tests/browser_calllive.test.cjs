'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync, mkdirSync} = require('node:fs');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {chromium} = require('playwright');
const fixture = require('./calllive_fixture.cjs');

const origin = 'https://calllive.test';
const app = path.resolve(__dirname, '../calllive');
const php = process.env.CALLLIVE_PHP || 'php';
const screenshotDir = process.env.CALLLIVE_SCREEN_DIR;
let browser;

const css = readFileSync(path.join(app, 'assets/css/calllive.css'), 'utf8');
const js = readFileSync(path.join(app, 'assets/js/calllive.js'), 'utf8');
const markup = {};
for (const role of ['operator', 'admin']) {
    markup[role] = execFileSync(php, [path.join(__dirname, 'test_access.php'), '--render', role], {encoding: 'utf8'});
    assert.match(markup[role].trimStart(), /^<div id="calllive"/);
}

before(async () => {
    browser = await chromium.launch({executablePath: process.env.CALLLIVE_CHROMIUM || undefined});
    if (screenshotDir) mkdirSync(screenshotDir, {recursive: true});
});
after(async () => { if (browser) await browser.close(); });

async function setup(t, overrides = {}) {
    const state = {
        role: 'operator', mode: 'normal', offset: 0, denied: false, recordStatus: 'active', visibility: false,
        requests: [], errors: [], external: [], ...overrides,
    };
    const context = await browser.newContext({viewport: {width: 1440, height: 900},
        timezoneId: state.timezone || 'UTC', colorScheme: 'light'});
    const page = await context.newPage();
    page.on('pageerror', (error) => state.errors.push(error.message));
    t.after(async () => {
        await context.close();
        assert.deepEqual(state.errors, []);
        assert.deepEqual(state.external, []);
    });
    if (state.visibility) await page.addInitScript(() => {
        Object.defineProperty(document, 'hidden', {get: () => Boolean(window.fixtureHidden)});
    });
    if (state.storageDisabled) await page.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('Unavailable', 'SecurityError'); }});
    });
    if (state.performance) await page.addInitScript(({interval}) => {
        const timer = window.setTimeout.bind(window);
        window.setTimeout = (handler, delay, ...args) => timer(handler, delay === 1000 ? interval : delay, ...args);
        const request = window.fetch.bind(window);
        window.callliveSamples = [];
        window.fetch = async (...args) => {
            const response = await request(...args);
            if (new URL(args[0]).searchParams.get('command') !== 'snapshot') return response;
            const parse = response.json.bind(response);
            response.json = async () => {
                const result = await parse();
                const start = performance.now();
                requestAnimationFrame(() => requestAnimationFrame(() => window.callliveSamples.push(performance.now() - start)));
                return result;
            };
            return response;
        };
    }, {interval: state.interval});
    await page.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) {
            state.external.push(url.origin);
            return route.abort();
        }
        if (url.pathname === '/panel') return route.fulfill({contentType: 'text/html; charset=utf-8', body:
            '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
            + '<link rel="stylesheet" href="/calllive.css"><title>CallLive</title></head><body style="margin:0">'
            + markup[state.role] + '<script src="/calllive.js"></script></body></html>'});
        if (url.pathname === '/calllive.css') return route.fulfill({contentType: 'text/css; charset=utf-8', body: css});
        if (url.pathname === '/calllive.js') return route.fulfill({contentType: 'application/javascript; charset=utf-8', body: js});
        if (url.pathname !== '/ajax.php') return route.fulfill({status: 404});
        const params = url.searchParams;
        const command = params.get('command');
        state.requests.push({command, params, method: request.method(), body: request.postData()});
        const count = state.requests.length;
        const now = Math.floor(Date.now() / 1000) + (state.performance ? count : 0);
        const date = {Date: new Date(now * 1000).toUTCString()};
        if (state.denied) return route.fulfill({status: 403, headers: date, json: {state: 'denied'}});
        if (state.waitForSnapshot && command === 'snapshot') await state.waitForSnapshot;
        if (command === 'history' && params.get('search') === 'Медленный' && state.slowHistory) await state.slowHistory;
        let json;
        if (command === 'snapshot') {
            json = state.mode === 'offline' ? {state: 'ami_offline', updated_at: now}
                : state.busy ? fixture.busySnapshot(now, state.busy) : fixture.snapshot(now + state.offset, state.mode);
            if (params.get('inventory') === '1') json.inventory = fixture.inventory(state.busy ? 500 : 5);
            if (state.collectorVersion) json.collector_version = state.collectorVersion;
        } else if (command === 'history') json = fixture.history(params.get('cursor'), params.get('search'));
        else if (command === 'call') json = fixture.record(state.recordStatus);
        else if (command === 'statistics') json = fixture.statistics(now, params.get('from'), params.get('to'));
        else if (command === 'diagnostics') json = fixture.diagnostics(state.role === 'admin', now);
        else if (command === 'settings') {
            if (state.rejectSettings || state.role !== 'admin') return route.fulfill({status: 403, json: {state: 'denied'}});
            json = {state: 'ready', thresholds: fixture.thresholds};
        } else if (command === 'extension') json = {state: 'ready', entry: {voicemail: 'novm'},
            features: {DND: 'YES', CF: '202', CFB: '', CFU: '', followme: 'DIRECT'}, devices: [
                {id: '201', tech: 'pjsip', devicetype: 'fixed', endpoint: {state: 'In use', aor_details: [{name: '201', registered: 1}]}},
            ]};
        else if (command === 'trunk') json = {state: 'ready', entry: {tech: 'pjsip', channelid: 'test-trunk', disabled: 'off'},
            registration: 'Registered', routes: [{name: 'Тестовый маршрут'}]};
        else return route.fulfill({status: 404});
        await route.fulfill({headers: date, json});
    });
    await page.goto(origin + '/panel');
    return {page, state, context};
}

const requests = (state, command) => state.requests.filter((entry) => entry.command === command);

async function textIs(page, selector, text) {
    await page.waitForFunction(([selector, text]) => document.querySelector(selector)?.textContent.includes(text),
        [selector, text], {timeout: 10000});
}

async function capture(page, label) {
    if (!screenshotDir) return;
    for (const theme of ['light', 'dark']) {
        await page.locator('#cl-theme').evaluate((select, theme) => {
            select.value = theme;
            select.dispatchEvent(new Event('change'));
        }, theme);
        await page.screenshot({path: path.join(screenshotDir, label + '-' + theme + '.png')});
    }
}

test('monitor, themes, filters, map, keyboard and entity cards', async (t) => {
    const {page, state} = await setup(t);
    await textIs(page, '#cl-status', 'Связь с АТС есть');
    assert.equal(await page.locator('#cl-count-connections').textContent(), '2');
    assert.equal(await page.locator('#cl-daily-peak').textContent(), '12');
    assert.equal(await page.locator('#cl-daily-longest').textContent(), '01:02:05');
    assert.equal(await page.locator('#cl-calls > tr').count(), 3);
    assert.match(await page.locator('#cl-alerts').textContent(), /Качество/);
    assert.equal(await page.locator('#cl-extensions b').count(), 0);
    await textIs(page, '#cl-extensions', '<b>Тест 201</b>');
    await capture(page, '01-monitor');
    await page.locator('#cl-theme').selectOption('dark');
    await page.locator('#cl-problem-filter').selectOption('ringing');
    assert.equal(await page.locator('#cl-calls > tr.cl-call-open').count(), 1);
    await page.locator('#cl-mode-map').click();
    assert.equal(await page.locator('.cl-map-edge[data-kind="bridged"]').count(), 0);
    assert.equal(await page.locator('.cl-map-edge[data-kind="observed"]').count(), 2);
    await textIs(page, '#cl-map-status', 'Скрыто фильтром: 2');
    await page.locator('#cl-problem-filter').selectOption('all');
    const bridgeLocator = page.locator('.cl-map-node[data-kind="bridge"]');
    assert.equal(await bridgeLocator.count(), 2);
    assert.equal(await page.locator('.cl-map-edge[data-kind="bridged"]').count(), 4);
    assert.equal(await page.locator('.cl-map-edge[data-tone="neutral"]').count(), 4);
    const stable = await bridgeLocator.first().getAttribute('transform');
    await page.locator('#cl-map-in').click();
    assert.equal(await page.locator('#cl-map-scale').textContent(), '125%');
    await page.locator('#cl-map-reset').click();
    assert.equal(await page.locator('#cl-map-scale').textContent(), '100%');
    state.mode = 'conference';
    await textIs(page, '#cl-map-svg', 'Групповое соединение');
    assert.equal(await bridgeLocator.count(), 2);
    assert.equal(await bridgeLocator.first().getAttribute('transform'), stable);
    assert.equal(await page.locator('.cl-map-edge[data-kind="bridged"]').count(), 5);
    await capture(page, '02-map');
    const extension = page.locator('.cl-map-node[data-cl-entity="extension:201"]');
    await extension.press('Enter');
    await textIs(page, '#cl-entity-legs', 'Включён');
    await textIs(page, '#cl-entity-legs', '202');
    await page.locator('#cl-entity-calls').waitFor();
    await capture(page, '07-extension');
    await page.keyboard.press('Escape');
    await page.locator('#cl-entity').waitFor({state: 'hidden'});
    await page.waitForFunction(() => document.activeElement?.dataset.clEntity === 'extension:201');
    await page.locator('.cl-map-node[data-cl-entity="trunk:6"]').press('Enter');
    await textIs(page, '#cl-entity-legs', 'Тестовый маршрут');
    await capture(page, '08-trunk');
    await page.locator('#cl-entity-call-list button').first().click();
    await textIs(page, '#cl-timeline', 'Перевод без консультации');
    await page.keyboard.press('Escape');
    await page.reload();
    await textIs(page, '#cl-status', 'Связь с АТС есть');
    assert.equal(await page.locator('#calllive').getAttribute('data-theme'), 'dark');
    assert.equal(await page.locator('#cl-mode-map').getAttribute('aria-pressed'), 'true');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('calllive.ui.v1')));
    assert.deepEqual(saved, {theme: 'dark', view: 'map'});
    state.mode = 'local';
    await textIs(page, '#cl-map-svg', 'Исходящий');
    assert.equal(await bridgeLocator.count(), 2);
    assert.equal(await page.locator('.cl-map-edge[data-kind="bridged"]').count(), 4);
    assert.equal(await page.locator('.cl-map-node[data-kind="unknown"]').count(), 1);
    state.mode = 'empty';
    await textIs(page, '#cl-map-status', 'Сейчас нет активных вызовов.');
    assert.equal(await page.locator('.cl-map-edge').count(), 0);
    assert.equal(await page.locator('#cl-count-connections').textContent(), '0');
});

test('timeline survives hangup, charts show gaps and history navigation keeps its cursor', async (t) => {
    const {page, state} = await setup(t);
    await textIs(page, '#cl-status', 'Связь с АТС есть');
    await page.locator('#cl-calls button').first().click();
    await textIs(page, '#cl-timeline', 'Перевод без консультации');
    await page.locator('#cl-timeline button').filter({hasText: 'Перевод без консультации'}).click();
    assert.equal(await page.locator('#cl-chart-channel').inputValue(), 'a');
    assert.equal(await page.locator('.cl-chart-event-marker').count(), 4);
    const markerTimes = await page.locator('.cl-chart-event-marker').evaluateAll((nodes) => nodes.map((node) => node.dataset.eventAt));
    assert.equal(new Set(markerTimes).size, 1);
    const path = await page.locator('.cl-chart-series').first().getAttribute('d');
    assert.equal((path.match(/M/g) || []).length, 2);
    await textIs(page, '#cl-quality-charts', 'Замеры недоступны');
    state.mode = 'empty';
    state.recordStatus = 'completed';
    await textIs(page, '#cl-detail-state', 'Разговор завершён. Данные сохранены.');
    assert.equal(await page.locator('#cl-detail').evaluate((dialog) => dialog.open), true);
    assert.equal(await page.locator('.cl-chart-event-marker').count(), 4);
    await capture(page, '04-call');
    const callCount = requests(state, 'call').length;
    await page.waitForTimeout(5100);
    assert.equal(requests(state, 'call').length, callCount);
    await page.keyboard.press('Escape');
    await page.locator('[data-cl-view="history"]').click();
    await textIs(page, '#cl-history-status', 'Показано: 1');
    await capture(page, '03-history');
    await page.locator('#cl-history-more').click();
    await textIs(page, '#cl-history', 'Страница 2');
    assert.equal(requests(state, 'history').at(-1).params.get('cursor'), 'next-page');
    await page.locator('#cl-history button').first().click();
    await textIs(page, '#cl-detail-state', 'Разговор завершён');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.closest('#cl-history'));
});

test('stale, unavailable, incompatible, visibility and terminated access are distinct', async (t) => {
    let release;
    const waiting = new Promise((resolve) => { release = resolve; });
    const {page, state} = await setup(t, {visibility: true, waitForSnapshot: waiting});
    t.after(() => release());
    await textIs(page, '#cl-calls', 'Ожидание данных');
    release();
    await textIs(page, '#cl-status', 'Связь с АТС есть');
    state.waitForSnapshot = null;
    state.offset = -25;
    await textIs(page, '#cl-status', 'Данные неактуальны');
    assert.equal(await page.locator('#cl-count-connections').textContent(), '—');
    state.mode = 'offline';
    await textIs(page, '#cl-status', 'AMI недоступен');
    state.offset = 0;
    state.mode = 'normal';
    state.collectorVersion = '15.0.4';
    await textIs(page, '#cl-status', 'Другая версия сборщика');
    await page.locator('#cl-mode-map').click();
    await page.evaluate(() => {
        window.fixtureHidden = true;
        document.dispatchEvent(new Event('visibilitychange'));
    });
    const before = requests(state, 'snapshot').length;
    await page.waitForTimeout(1350);
    assert.equal(requests(state, 'snapshot').length, before);
    await page.evaluate(() => {
        window.fixtureHidden = false;
        for (let i = 0; i < 3; i++) document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(350);
    assert.equal(requests(state, 'snapshot').length, before + 1);
    state.denied = true;
    await textIs(page, '#cl-status', 'Доступ завершён');
    assert.equal(await page.locator('.cl-map-node').count(), 0);
    await textIs(page, '#cl-extensions', 'Текущие состояния номеров недоступны');
    const stopped = requests(state, 'snapshot').length;
    await page.waitForTimeout(1200);
    assert.equal(requests(state, 'snapshot').length, stopped);
});

test('the latest history search wins and statistics distinguish zero from no observation', async (t) => {
    let release;
    const slow = new Promise((resolve) => { release = resolve; });
    const {page, state} = await setup(t, {slowHistory: slow});
    t.after(() => release());
    await textIs(page, '#cl-status', 'Связь с АТС есть');
    await page.locator('[data-cl-view="history"]').click();
    await textIs(page, '#cl-history-status', 'Показано: 1');
    await page.locator('#cl-history-search').fill('Медленный');
    const slowRequest = page.waitForRequest((request) => new URL(request.url()).searchParams.get('search') === 'Медленный');
    await page.locator('#cl-history-form button').click();
    await slowRequest;
    await page.locator('#cl-history-search').fill('Быстрый');
    await page.locator('#cl-history-form button').click();
    await textIs(page, '#cl-history', 'Быстрый');
    release();
    await page.waitForTimeout(150);
    assert.doesNotMatch(await page.locator('#cl-history').textContent(), /Медленный/);
    await page.locator('[data-cl-view="statistics"]').click();
    await textIs(page, '#cl-statistics', fixture.day);
    assert.equal(await page.locator('#cl-stat-completed').textContent(), '4');
    assert.match(await page.locator('#cl-stat-answered').textContent(), /3.*75/);
    assert.match(await page.locator('#cl-hour-chart .cl-chart-bar title').first().textContent(), /09 · 0$/);
    assert.equal(await page.locator('#cl-trunk-peaks tr td').last().textContent(), '2');
    await capture(page, '05-statistics');
    await page.locator('#cl-stat-day').selectOption(fixture.priorDay);
    await textIs(page, '#cl-hour-chart', 'Нет наблюдений');
    await page.locator('[data-cl-view="diagnostics"]').click();
    await textIs(page, '#cl-diagnostics-fields', 'Журнал вызовов');
    assert.equal(await page.locator('#cl-update').isVisible(), false);
    assert.equal(await page.locator('#cl-update-command').inputValue(), '');
    assert.equal(requests(state, 'settings').length, 0);
    await capture(page, '06-diagnostics');
});

test('calendar selection covers a daylight-saving transition and marks missing days', async (t) => {
    const {page} = await setup(t, {timezone: 'Europe/Berlin'});
    await textIs(page, '#cl-status', 'Связь с АТС есть');
    await page.locator('[data-cl-view="statistics"]').click();
    await page.locator('#cl-statistics-from').fill('2026-10-24');
    await page.locator('#cl-statistics-to').fill('2026-10-26');
    await page.locator('#cl-statistics-form button').click();
    await textIs(page, '#cl-statistics', '2026-10-26');
    assert.deepEqual(await page.locator('#cl-stat-day option').allTextContents(), ['2026-10-24', '2026-10-25', '2026-10-26']);
    assert.equal(await page.locator('#cl-stat-completed').textContent(), '—');
    assert.equal(await page.locator('#cl-stat-answered').textContent(), '—');
    await textIs(page, '#cl-load-chart', 'Нет наблюдений');
});

test('administrator settings use POST and CSRF, fullscreen and responsive layouts', async (t) => {
    const {page, state} = await setup(t, {role: 'admin', storageDisabled: true});
    await textIs(page, '#cl-status', 'Связь с АТС есть');
    await page.locator('#cl-theme').selectOption('dark');
    const fullscreen = page.locator('#cl-fullscreen');
    if (await fullscreen.isVisible()) {
        await fullscreen.click();
        await page.waitForFunction(() => document.fullscreenElement?.id === 'calllive');
        await fullscreen.click();
        await page.waitForFunction(() => !document.fullscreenElement);
    }
    await page.locator('[data-cl-view="diagnostics"]').click();
    await page.locator('#cl-update').waitFor();
    assert.equal(await page.locator('#cl-update-command').inputValue(), 'bash /fixture/update-root.sh');
    state.rejectSettings = true;
    await page.locator('#cl-threshold-form button').click();
    await textIs(page, '#cl-settings-status', 'Нужны действующая сессия');
    state.rejectSettings = false;
    await page.locator('#cl-threshold-form button').click();
    await textIs(page, '#cl-settings-status', 'Пороги сохранены');
    const save = requests(state, 'settings').at(-1);
    assert.equal(save.method, 'POST');
    assert.equal(new URLSearchParams(save.body).get('csrf'), 'fixture-token');
    await page.emulateMedia({reducedMotion: 'reduce'});
    assert.equal(await page.locator('#calllive').evaluate((node) => getComputedStyle(node).animationName), 'none');
    for (const [width, height] of [[1280, 720], [1920, 1080], [3840, 2160], [390, 844]]) {
        await page.setViewportSize({width, height});
        for (const view of ['monitor', 'history', 'statistics', 'diagnostics']) {
            await page.locator('[data-cl-view="' + view + '"]').click();
            await page.locator('#cl-view-' + view).waitFor();
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
            assert.equal(overflow, false, width + 'px horizontal overflow in ' + view);
        }
    }
    await page.setViewportSize({width: 720, height: 450});
    await page.locator('[data-cl-view="monitor"]').click();
    await page.locator('#cl-mode-map').click();
    assert.equal(await page.locator('.cl-map-node').count() > 0, true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    assert.equal(await page.locator('#cl-map-scroll').evaluate((map) => map.scrollWidth > map.clientWidth), true);
});

const cycles = Number(process.env.CALLLIVE_PERF_CYCLES || 0);
test('100 groups and 500 extensions, bounded update latency and heap', {skip: !cycles, timeout: 4200000}, async (t) => {
    const interval = Number(process.env.CALLLIVE_PERF_INTERVAL || 1000);
    const {page, state, context} = await setup(t, {busy: 100, performance: true, interval});
    await textIs(page, '#cl-count-connections', '100');
    await page.locator('#cl-mode-map').click();
    assert.equal(await page.locator('.cl-map-edge').count(), 200);
    assert.equal(await page.locator('#cl-extensions .cl-entity-link').count(), 500);
    const cdp = await context.newCDPSession(page);
    const heap = async () => {
        await cdp.send('HeapProfiler.collectGarbage');
        return (await cdp.send('Runtime.getHeapUsage')).usedSize;
    };
    await page.waitForFunction(() => window.callliveSamples.length >= 100, null, {timeout: 180000});
    const startHeap = await heap();
    const startSamples = await page.evaluate(() => window.callliveSamples.length);
    await page.waitForFunction((target) => window.callliveSamples.length >= target,
        startSamples + cycles, {timeout: 4080000});
    const endHeap = await heap();
    const samples = await page.evaluate((start) => window.callliveSamples.slice(start), startSamples);
    samples.sort((a, b) => a - b);
    const p95 = samples[Math.ceil(samples.length * .95) - 1];
    const growth = (endHeap - startHeap) / startHeap * 100;
    console.log(JSON.stringify({chromium: browser.version(), cycles: samples.length, interval, p95Ms: p95, heapGrowthPercent: growth}));
    assert.ok(p95 <= 200, 'p95 ' + p95 + ' ms');
    assert.ok(growth <= 20, 'heap growth ' + growth + '%');
    state.busy = 102;
    await textIs(page, '#cl-map-status', 'По пределу карты скрыто: вызовов 2');
    await page.locator('#cl-mode-table').click();
    assert.equal(await page.locator('#cl-calls tr.cl-call-open').count(), 102);
});
