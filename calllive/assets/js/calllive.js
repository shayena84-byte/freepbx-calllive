(() => {
    'use strict';

    const root = document.getElementById('calllive');
    if (!root) return;

    const byId = (id) => document.getElementById(id);
    const unknown = '—';
    const connectedPhases = new Set(['connected', 'held', 'conference']);
    const detailDialog = byId('cl-detail');
    const entityDialog = byId('cl-entity');
    const detailNumber = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 2});
    const percent = new Intl.NumberFormat('ru-RU', {style: 'percent', maximumFractionDigits: 1});
    const callButtons = new Map();
    const entityButtons = new Map();
    const historyButtons = new Map();
    const liveTables = new Map();
    const viewRequests = new Map();
    const preferenceKey = 'calllive.ui.v1';
    const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
    const mediaBridges = new Set(['simple_bridge', 'native_rtp', 'softmix']);
    const mapGroupLimit = 100;
    const mapLegLimit = 300;
    const mapColumns = {
        trunk: 24,
        bridge: 365,
        endpoint: 706,
    };
    const phases = {
        connected: ['Разговор', 'ok'],
        held: ['Удержание', 'wait'],
        conference: ['Групповое соединение', 'ok'],
        ringing: ['Дозвон', 'wait'],
        queue: ['В очереди', 'wait'],
        parked: ['Припаркован', 'wait'],
        waiting: ['Ожидание', 'wait'],
        service: ['Сервис АТС', 'neutral'],
        setup: ['Есть канал', 'neutral'],
        unknown: ['Неизвестно', 'neutral'],
    };

    const health = {
        ready: ['Связь с АТС есть', 'ok', ''],
        ami_offline: ['AMI недоступен', 'danger', 'Проверьте доступность AMI на локальном порту Asterisk и журнал службы freepbx-calllive.'],
        ami_auth: ['Ошибка входа в AMI', 'danger', 'Проверьте имя, секрет и ACL отдельной учётной записи AMI.'],
        ami_action: ['AMI отклонил запрос', 'danger', 'Проверьте доступность действий CoreShowChannels, BridgeList и ExtensionStateList и журнал службы.'],
        snapshot_limit: ['Слишком много данных', 'danger', 'Размер снимка превысил предел панели. Подробности есть в журнале службы.'],
        collector_unavailable: ['Нет свежего снимка', 'danger', 'Проверьте службу freepbx-calllive и доступ FreePBX к её файлу состояния.'],
        stale: ['Данные неактуальны', 'wait', 'Ожидание свежего снимка от сборщика.'],
        incompatible: ['Другая версия сборщика', 'wait', 'Совместимость истории и графиков можно проверить в «Диагностике».'],
        request_error: ['Связь с FreePBX потеряна', 'danger', 'Панель повторит запрос автоматически.'],
        access_denied: ['Доступ завершён', 'danger', 'Войдите в FreePBX с доступом к разделу «Монитор телефонии» и обновите страницу.'],
    };

    let inventory = null;
    let inventoryChecked = 0;
    let inventoryError = false;
    let snapshot = null;
    let lastSnapshotAt = null;
    let lastSnapshotAge = 0;
    let lastSnapshotCheck = 0;
    let paintedState = null;
    let receivedAt = 0;
    let liveCalls = new Map();
    let liveEntities = new Map();
    let extensions = [];
    let selectedCall = '';
    let detailSignature = '';
    let lastCall = null;
    let callTrigger = null;
    let selectedEntity = null;
    let entityTrigger = null;
    let currentView = 'monitor';
    const preferences = readPreferences();
    const mapNodes = new Map();
    const mapEdges = new Map();
    const mapSlots = new Map();
    let mapZoom = 1;
    let mapHeight = 175;
    let thresholds = {quality: 65, loss: 2, wait: 30, sustain: 10};
    let problems = new Map();
    let recordSelection = null;
    let shownRecord = null;
    let selectedEvent = null;
    let historyCursor = null;
    let historyRecords = [];
    let statisticsData = {};
    let statisticDays = [];
    let accessDenied = false;
    let settingsRequest = null;
    let pbxDatesInitialized = false;

    function node(tag, value = '', className = '') {
        const element = document.createElement(tag);
        element.textContent = value;
        if (className) element.className = className;
        return element;
    }

    function badge(text, tone) {
        const element = node('span', text, 'cl-badge');
        element.dataset.tone = tone;
        return element;
    }

    function setText(element, value) {
        const text = value ?? '';
        if (element.textContent !== text) element.textContent = text;
    }

    function showMessage(id, message) {
        const element = byId(id);
        setText(element, message);
        element.hidden = !message;
    }

    function cell(row, value, className = '') {
        const element = node('td', typeof value === 'string' ? value : '', className);
        if (typeof value !== 'string') element.appendChild(value);
        row.appendChild(element);
    }

    function table(id, rows, width, emptyText) {
        const body = byId(id);
        const content = document.createDocumentFragment();
        if (rows.length) {
            rows.forEach((row) => content.appendChild(row));
        } else {
            const row = node('tr');
            const message = node('td', emptyText, 'cl-empty');
            message.colSpan = width;
            row.appendChild(message);
            content.appendChild(row);
        }
        body.textContent = '';
        body.appendChild(content);
    }

    function reconcileChildren(parent, children) {
        let next = parent.firstChild;
        for (const child of children) {
            if (child === next) next = next.nextSibling;
            else parent.insertBefore(child, next);
        }
        while (next) {
            const removed = next;
            next = next.nextSibling;
            removed.remove();
        }
    }

    function liveTable(id, entries, width, emptyText, createRow) {
        const previous = liveTables.get(id) || new Map();
        const current = new Map();
        const rows = entries.map((entry) => {
            const old = previous.get(entry.key);
            const row = old && old.signature === entry.signature ? old.row : createRow(entry);
            if ('age' in entry) setText(row.lastElementChild, duration(entry.age));
            const button = row.querySelector('button');
            if (button && button.dataset.clCall) callButtons.set(entry.key, button);
            if (button && button.dataset.clEntity) entityButtons.set(entry.key, button);
            current.set(entry.key, {row, signature: entry.signature});
            return row;
        });
        if (rows.length) reconcileChildren(byId(id), rows);
        else if (byId(id).textContent !== emptyText) table(id, [], width, emptyText);
        liveTables.set(id, current);
    }

    function techName(tech) {
        const value = String(tech).toUpperCase();
        if (value === 'ZAP') return 'DAHDI';
        return value === 'IAX' ? 'IAX2' : value;
    }

    function dialKey(dial) {
        const match = String(dial).match(/^(PJSIP|SIP|IAX2|DAHDI|ZAP)\/([^/@\s,;&]+)(?:\/.*)?$/i);
        if (!match) return '';
        const tech = techName(match[1]);
        if (tech === 'DAHDI' && !/^\d+$/.test(match[2])) return '';
        return tech + '/' + match[2];
    }

    function channelKey(name) {
        const match = name.match(/^([^/]+)\/([^/]+)-[0-9a-f]+$/i);
        return match ? dialKey(match[1] + '/' + match[2]) : '';
    }

    function index(map, key, value) {
        if (!key) return;
        if (!map.has(key)) map.set(key, new Set());
        map.get(key).add(value);
    }

    function buildLookups(data, hints) {
        const numbers = new Map(data.extensions.map((item) => [String(item.extension), item]));
        const states = new Map();
        const hintDevices = new Map();
        const fixedDevices = new Map();
        const trunks = new Map();
        for (const hint of hints) {
            if (!numbers.has(hint.ext)) continue;
            states.set(hint.ext, hint.status);
            for (const dial of hint.hint.split(',', 1)[0].split('&')) {
                index(hintDevices, dialKey(dial.trim()), hint.ext);
            }
        }
        for (const device of data.devices) {
            if (!numbers.has(String(device.user)) || device.devicetype === 'adhoc') continue;
            const tech = techName(device.tech);
            const key = dialKey(device.dial) || (tech === 'DAHDI' ? '' : dialKey(tech + '/' + device.id));
            index(fixedDevices, key, String(device.user));
        }
        for (const trunk of data.trunks) index(trunks, dialKey(techName(trunk.tech) + '/' + trunk.channelid), trunk);
        return {numbers, states, hintDevices, fixedDevices, trunks};
    }

    function assign(channel, lookup) {
        const key = channelKey(channel.name);
        const phones = lookup.hintDevices.get(key) || lookup.fixedDevices.get(key) || new Set();
        const providers = lookup.trunks.get(key) || new Set();
        if (phones.size === 1 && !providers.size) {
            return {channel, extension: lookup.numbers.get(phones.values().next().value)};
        }
        if (providers.size === 1 && !phones.size) {
            return {channel, trunk: providers.values().next().value, key};
        }
        return {channel, ambiguous: phones.size + providers.size > 1};
    }

    function formatNumber(value) {
        return value && !/^<?(?:unknown|none|unspecified|null)>?$/i.test(value) ? value : '';
    }

    function participant(item) {
        const {channel, extension, trunk} = item;
        const element = node('span', '', 'cl-participant');
        element.title = channel.name;
        let label;
        let detail;

        if (extension) {
            label = [String(extension.extension), extension.name].filter(Boolean).join(' · ');
        } else if (trunk) {
            const caller = formatNumber(channel.caller);
            const connected = formatNumber(channel.connected);
            const endpoint = item.key.split('/')[1];
            const dialed = channel.dialed === endpoint ? '' : channel.dialed;
            if (channel.direction === 'in') {
                label = caller || 'Входящий канал';
                detail = [formatNumber(channel.caller_name), 'Входящий'].filter((value) => value && value !== label).join(' · ');
            } else if (channel.direction === 'out') {
                label = dialed || (connected !== caller ? connected : '') || 'Исходящий канал';
                detail = 'Исходящий';
            } else {
                label = 'Внешний канал';
                detail = [caller && 'Caller ID ' + caller, connected && connected !== caller && 'Connected Line ' + connected]
                    .filter(Boolean).join(' · ');
            }
        } else {
            label = formatNumber(channel.caller) || formatNumber(channel.caller_name) || channel.name;
            detail = item.ambiguous ? 'Несколько соответствий' : '';
        }
        element.appendChild(node('strong', label));
        const technical = [detail, channel.name].filter((value) => value && value !== label).join(' · ');
        if (technical) element.appendChild(node('small', technical));
        return element;
    }

    function trunkName(trunk) {
        return trunk.name || techName(trunk.tech) + '/' + trunk.channelid;
    }

    function formatDuration(seconds) {
        if (!Number.isFinite(seconds)) return unknown;
        const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
        return parts.map((part) => String(part).padStart(2, '0')).join(':');
    }

    function duration(seconds) {
        return Number.isFinite(seconds) ? formatDuration(seconds + Math.floor((performance.now() - receivedAt) / 1000)) : unknown;
    }

    function timeLabel(timestamp) {
        return new Date(timestamp * 1000).toLocaleTimeString('ru-RU');
    }

    function callKey(group) {
        return JSON.stringify([...group.channels].sort());
    }

    function detailFields(fields) {
        const list = node('dl', '', 'cl-detail-fields');
        for (const [label, value] of fields) {
            const entry = node('div');
            entry.appendChild(node('dt', label));
            entry.appendChild(node('dd', value === null || value === undefined || value === '' ? unknown : String(value)));
            list.appendChild(entry);
        }
        return list;
    }

    function measure(value, unit = '') {
        return Number.isFinite(value) ? detailNumber.format(value) + unit : unknown;
    }

    function packetLoss(lost, total) {
        if (!Number.isInteger(lost) || !Number.isInteger(total) || total < 20 || lost < 0 || lost > total) {
            return null;
        }
        return lost * 100 / total;
    }

    function timing(value) {
        return Number.isFinite(value) && value >= 0 ? value : null;
    }

    function qualityFactor(value, good, poor) {
        if (value === null) return 1;
        return 1 - Math.min(1, Math.max(0, (value - good) / (poor - good)));
    }

    function channelQuality(rtp) {
        if (!rtp || (rtp.sampled_at && snapshot && snapshot.updated_at - rtp.sampled_at > 15)) return null;
        const inbound = Number.isInteger(rtp.rx_packets) && rtp.rx_packets >= 0
            ? packetLoss(rtp.rx_lost, rtp.rx_packets + rtp.rx_lost) : null;
        const outbound = packetLoss(rtp.tx_lost, rtp.tx_packets);
        const losses = [inbound, outbound].filter((value) => value !== null);
        const jitter = timing(rtp.rx_jitter_ms);
        const rtt = timing(rtp.rtt_ms);
        if (!losses.length || (jitter === null && rtt === null)) return null;

        // Loss is a percentage. Jitter and round-trip time are in milliseconds.
        const loss = Math.max(...losses);
        const score = 100 * qualityFactor(loss, 0.1, 10) * qualityFactor(jitter, 20, 100)
            * qualityFactor(rtt, 150, 800);
        return {score: Math.round(score), partial: losses.length < 2 || jitter === null || rtt === null,
            loss, jitter, rtt, factors: {loss: qualityFactor(loss, 0.1, 10),
                jitter: qualityFactor(jitter, 20, 100), rtt: qualityFactor(rtt, 150, 800)}};
    }

    function callQuality(people, channelCount) {
        let score = null;
        let partial = people.length < channelCount;
        for (const {channel} of people) {
            const quality = channelQuality(channel.rtp);
            if (!quality) {
                partial = true;
                continue;
            }
            score = score === null ? quality.score : Math.min(score, quality.score);
            partial = partial || quality.partial;
        }
        return score === null ? null : {score, partial};
    }

    function qualityBadge(quality, missing = 'Недостаточно замеров RTP/RTCP') {
        const element = node('span', '', 'cl-quality');
        if (!quality) {
            element.appendChild(badge(unknown, 'neutral'));
            element.title = missing;
            element.setAttribute('aria-label', missing);
            return element;
        }
        const {score, partial} = quality;
        const tone = score >= 85 ? 'ok' : score >= 65 ? 'wait' : 'danger';
        element.dataset.tone = tone;
        element.appendChild(badge(score + '%', tone));
        const track = node('span', '', 'cl-quality-track');
        track.setAttribute('aria-hidden', 'true');
        const fill = node('i');
        fill.style.width = Math.max(0, Math.min(100, score)) + '%';
        track.appendChild(fill);
        element.appendChild(track);
        element.title = 'Оценка по худшему измеренному каналу';
        if (partial) {
            element.title += '. Часть замеров недоступна';
            element.appendChild(node('small', 'частично', 'cl-quality-note'));
        }
        return element;
    }

    function channelDetails(item) {
        const {channel, extension, trunk} = item;
        const leg = node('article', '', 'cl-detail-leg');
        const direction = {in: 'Входящий', out: 'Исходящий'}[channel.direction];
        const label = extension ? [extension.extension, extension.name].filter(Boolean).join(' · ')
            : trunk ? ['Транк ' + trunkName(trunk), direction].filter(Boolean).join(' · ')
                : 'Канал ' + channel.name.split('/')[0];
        leg.appendChild(node('h3', label));
        leg.appendChild(node('p', channel.name, 'cl-detail-channel'));
        const location = [channel.exten, channel.context].filter(Boolean).join(' @ ');
        leg.appendChild(detailFields([
            ['Состояние канала', channel.held ? 'Удержание' : channel.state],
            ['Caller ID / Connected Line', [formatNumber(channel.caller) || unknown,
                formatNumber(channel.connected) || unknown].join(' / ')],
            ['Точка диалплана', location],
            ['Приложение Asterisk', channel.app],
            ['Uniqueid', channel.id],
            ['Linkedid', channel.linked],
            ['Мост Asterisk', [channel.bridge_type, channel.bridge].filter(Boolean).join(' · ')],
        ]));

        leg.appendChild(node('h4', 'Качество аудиоканала'));
        const codecs = channel.codecs || {};
        const rtp = channel.rtp || {};
        leg.appendChild(detailFields([
            ['Нативные кодеки', codecs.native],
            ['Формат чтения / записи в АТС', [codecs.read || unknown, codecs.write || unknown].join(' / ')],
            ['RTP принято / отправлено', measure(rtp.rx_packets) + ' / ' + measure(rtp.tx_packets)],
            ['Джиттер на приёме в АТС', measure(rtp.rx_jitter_ms, ' мс')],
            ['Потери на приёме в АТС', measure(rtp.rx_lost, ' пак.')],
            ['Потери по отчёту удалённой стороны', measure(rtp.tx_lost, ' пак.')],
            ['RTT по RTCP', measure(rtp.rtt_ms, ' мс')],
        ]));
        let note = 'Показатели RTP/RTCP появятся, когда их предоставит Asterisk. При прямой передаче RTP замеры на АТС могут быть недоступны.';
        if (!/^(PJSIP|SIP)\//i.test(channel.name)) {
            note = 'Измерения RTP/RTCP доступны для аудиоканалов SIP и PJSIP.';
        } else if (rtp.sampled_at) {
            const time = new Date(rtp.sampled_at * 1000).toLocaleTimeString('ru-RU');
            note = 'Снимок RTP/RTCP в ' + time + '. «—» означает, что замер недоступен.';
        }
        leg.appendChild(node('p', note, 'cl-detail-note'));
        return leg;
    }

    function renderCallDetail(data, assigned) {
        if (!selectedCall || recordSelection?.archived || recordSelection?.finished) return;
        const available = data.state === 'ready';
        const group = available && data.groups.find((item) =>
            callKey(item) === selectedCall);
        const stateNode = byId('cl-detail-state');
        const age = byId('cl-detail-age');
        const quality = byId('cl-detail-quality');
        if (data.state === 'access_denied') {
            lastCall = null;
            detailSignature = '';
            byId('cl-detail-legs').textContent = '';
            age.textContent = '';
            quality.textContent = '';
            stateNode.textContent = 'Доступ завершён.';
            return;
        }
        if (!group) {
            const sameParticipants = available && lastCall && data.channels.some((channel) => lastCall.ids.has(channel.id));
            const status = available ? (sameParticipants ? 'Состав соединения изменился.' : 'Вызов больше не наблюдается.')
                : 'Данные разговора временно недоступны.';
            if (stateNode.textContent !== status) stateNode.textContent = status;
            age.textContent = lastCall ? lastCall.age + ' · последний снимок ' + timeLabel(lastCall.at) : '';
            return;
        }
        const state = (phases[group.phase] || phases.unknown)[0];
        if (stateNode.textContent !== state) stateNode.textContent = state;
        lastCall = {ids: new Set(group.channels), age: 'С начала вызова ' + duration(group.age), at: data.updated_at};
        age.textContent = lastCall.age;
        const people = group.channels.map((id) => assigned.get(id)).filter(Boolean);
        const signature = JSON.stringify([people, group.phase, people.map(({channel}) => channelQuality(channel.rtp))]);
        if (signature === detailSignature) return;
        detailSignature = signature;
        quality.textContent = 'Качество ';
        quality.appendChild(qualityBadge(callQuality(people, group.channels.length)));
        const legs = byId('cl-detail-legs');
        legs.textContent = '';
        people.forEach((person) => legs.appendChild(channelDetails(person)));
    }

    function callButton(key, label) {
        const button = node('button', label, 'cl-detail-link cl-call-details');
        button.type = 'button';
        button.dataset.clCall = key;
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-controls', 'cl-detail');
        return button;
    }

    function callRow(call) {
        const {group, people, activeProblems, key, quality} = call;
        const row = node('tr', '', 'cl-call-open');
        row.dataset.clCall = key;
        row.classList.toggle('cl-call-problem', activeProblems.length > 0);
        const [label, tone] = phases[group.phase] || phases.unknown;
        const connected = connectedPhases.has(group.phase);
        cell(row, badge(label, tone));
        const peopleCell = node('div');
        const participants = node('div', '', 'cl-participants');
        const meta = node('div', '', 'cl-call-meta');
        peopleCell.append(participants, meta);
        const trunks = new Set();
        people.forEach((person, position) => {
            if (position) {
                const join = node('span', connected && people.length === 2 ? '↔' : '·', 'cl-join');
                join.setAttribute('aria-hidden', 'true');
                participants.appendChild(join);
            }
            participants.appendChild(participant(person));
            if (person.trunk) trunks.add(trunkName(person.trunk));
        });
        const button = callButton(key, 'Подробнее');
        const names = people.map(({channel, extension, trunk}) => extension ? extension.extension
            : trunk ? trunkName(trunk) : channel.name);
        button.setAttribute('aria-label', 'Подробнее о вызове · ' + names.join(', '));
        meta.appendChild(button);
        for (const problem of activeProblems) meta.appendChild(badge(problem.label, problem.kind === 'wait' ? 'wait' : 'danger'));
        cell(row, peopleCell);
        cell(row, Array.from(trunks).join(', ') || unknown);
        cell(row, connected ? qualityBadge(quality)
            : qualityBadge(null, 'Оценка доступна после соединения и получения замеров'));
        cell(row, unknown, 'cl-time cl-call-age');
        return row;
    }

    function openLiveCall(key, trigger) {
        const call = liveCalls.get(key);
        if (!call || accessDenied) return;
        if (entityDialog.open) {
            trigger = entityTrigger;
            closeEntity();
            entityDialog.close();
        }
        callTrigger = trigger;
        selectedCall = key;
        renderCallDetail(snapshot, new Map(call.people.map((item) => [item.channel.id, item])));
        if (call.group.call_id) openRecord(call.group.call_id, false);
        detailDialog.showModal();
    }

    function renderCurrentCalls() {
        const filter = byId('cl-problem-filter').value;
        const calls = [...liveCalls.values()].filter(({group, activeProblems}) => filter === 'all'
            || group.phase === filter || activeProblems.some((problem) => filter === 'problems' || problem.kind === filter));
        if (preferences.view === 'map') {
            if (paintedState === 'ready') renderMap(calls, liveCalls.size - calls.length);
            return;
        }
        const focusedKey = document.activeElement?.dataset.clCall;
        callButtons.clear();
        const empty = liveCalls.size ? 'Подходящих вызовов нет.' : 'Сейчас нет активных вызовов.';
        liveTable('cl-calls', calls, 5, empty, callRow);
        if (focusedKey && document.activeElement === document.body) {
            (callButtons.get(focusedKey) || byId('cl-calls-title')).focus({preventScroll: true});
        }
    }

    function mapModel(calls) {
        const nodes = new Map();
        const edges = [];
        let omittedLegs = 0;
        const shownCalls = calls.slice(0, mapGroupLimit);
        for (const {key, group, people} of shownCalls) {
            const [phase] = phases[group.phase] || phases.unknown;
            for (const {channel, extension, trunk, ambiguous} of people) {
                if (edges.length >= mapLegLimit) {
                    omittedLegs++;
                    continue;
                }
                // A waiting group may share a Linkedid or a holding bridge. Only an observed media
                // bridge gets a solid line. Local pairs spanning two bridges remain separate here.
                const bridged = connectedPhases.has(group.phase) && channel.state === 'up'
                    && channel.bridge && mediaBridges.has(channel.bridge_type);
                const center = bridged ? 'bridge:' + channel.bridge : 'group:' + key;
                if (!nodes.has(center)) nodes.set(center, {
                    column: 'bridge', kind: bridged ? 'bridge' : 'group',
                    label: phase, detail: bridged ? 'Мост Asterisk' : 'Наблюдаемая группа', call: key,
                });
                const entity = trunk ? 'trunk:' + trunk.trunkid : extension ? 'extension:' + extension.extension : '';
                const id = entity || 'channel:' + channel.id;
                if (!nodes.has(id)) nodes.set(id, {
                    column: trunk ? 'trunk' : 'endpoint',
                    kind: trunk ? 'trunk' : extension ? 'extension' : 'unknown',
                    label: trunk ? trunkName(trunk) : extension ? String(extension.extension)
                        : ambiguous ? 'Несколько соответствий' : 'Не сопоставлен',
                    detail: trunk ? techName(trunk.tech) + '/' + trunk.channelid
                        : extension ? extension.name || 'Внутренний номер' : channel.name,
                    entity, call: entity ? '' : key,
                });
                const direction = trunk && channel.direction === 'in' ? 'Входящий'
                    : trunk && channel.direction === 'out' ? 'Исходящий' : '';
                const quality = connectedPhases.has(group.phase) ? channelQuality(channel.rtp) : null;
                edges.push({key: JSON.stringify([key, center, channel.id]), from: id, to: center,
                    call: key, kind: bridged ? 'bridged' : 'observed', quality: quality ? quality.score : null,
                    label: [channel.name, phase, direction, bridged ? 'Канал в мосту' : 'Канал в группе',
                        quality ? 'Качество ' + quality.score + '%' : 'Качество не измерено'].filter(Boolean).join(' · ')});
            }
        }
        return {nodes, edges, omittedCalls: calls.length - new Set(edges.map((edge) => edge.call)).size, omittedLegs};
    }

    function positionMapNodes(nodes) {
        const occupied = new Map(Object.keys(mapColumns).map((column) => [column, new Set()]));
        for (const [key, slot] of mapSlots) {
            if (nodes.has(key)) occupied.get(slot.column).add(slot.index);
            else mapSlots.delete(key);
        }
        for (const [key, item] of nodes) {
            const positions = occupied.get(item.column);
            if (!mapSlots.has(key)) {
                let index = 0;
                while (positions.has(index)) index++;
                mapSlots.set(key, {column: item.column, index});
                positions.add(index);
            }
            item.x = mapColumns[item.column];
            item.y = 48 + mapSlots.get(key).index * 68;
        }
    }

    function mapElement(container, cache, entries, draw) {
        const next = new Map();
        const elements = [];
        for (const [key, item] of entries) {
            const signature = JSON.stringify(item);
            const previous = cache.get(key);
            const element = previous && previous.signature === signature ? previous.element : draw(item);
            element.dataset.mapKey = key;
            next.set(key, {element, signature});
            elements.push(element);
        }
        reconcileChildren(container, elements);
        cache.clear();
        for (const [key, item] of next) cache.set(key, item);
    }

    function mapAction(element, label, call, entity = '') {
        element.setAttribute('role', 'button');
        element.setAttribute('tabindex', '0');
        element.setAttribute('aria-label', label);
        element.setAttribute('aria-haspopup', 'dialog');
        if (entity) element.dataset.clEntity = entity;
        else element.dataset.clCall = call;
        return element;
    }

    function drawMapNode(item) {
        const shorten = (value) => value.length > 28 ? value.slice(0, 27) + '…' : value;
        const label = item.label + ' · ' + item.detail;
        const element = mapAction(svgNode('g', {class: 'cl-map-node', 'data-kind': item.kind,
            transform: 'translate(' + item.x + ' ' + item.y + ')'}), label, item.call, item.entity);
        element.append(svgNode('title', {}, label), svgNode('rect', {width: 218, height: 48, rx: 7}),
            svgNode('text', {x: 10, y: 19}, shorten(item.label)),
            svgNode('text', {x: 10, y: 37, class: 'cl-map-secondary'}, shorten(item.detail)));
        return element;
    }

    function drawMapEdge(edge) {
        const {quality, label, call, x1, y1, x2, y2, offset} = edge;
        const tone = quality === null ? 'neutral' : quality >= 85 ? 'ok' : quality >= 65 ? 'wait' : 'danger';
        const element = mapAction(svgNode('g', {class: 'cl-map-edge', 'data-kind': edge.kind, 'data-tone': tone}), label, call);
        const middle = (x1 + x2) / 2;
        const path = ['M', x1, y1, 'C', middle, y1 + offset, middle, y2 + offset, x2, y2].join(' ');
        element.append(svgNode('title', {}, label), svgNode('path', {d: path, class: 'cl-map-edge-track'}),
            svgNode('path', {d: path, class: 'cl-map-edge-hit'}));
        if (quality !== null) element.appendChild(svgNode('text', {x: middle, y: (y1 + y2) / 2 + offset * .75 - 6,
            'text-anchor': 'middle', 'pointer-events': 'none'}, quality + '%'));
        return element;
    }

    function renderMap(calls, hidden) {
        const {nodes, edges, omittedCalls, omittedLegs} = mapModel(calls);
        const focused = document.activeElement?.dataset.mapKey;
        positionMapNodes(nodes);
        const pairs = new Map();
        const segments = edges.map((edge) => {
            const from = nodes.get(edge.from);
            const to = nodes.get(edge.to);
            const right = from.x > to.x;
            const pair = JSON.stringify([edge.from, edge.to]);
            const n = pairs.get(pair) || 0;
            pairs.set(pair, n + 1);
            return [edge.key, {...edge, x1: from.x + (right ? 0 : 218), y1: from.y + 24,
                x2: to.x + (right ? 218 : 0), y2: to.y + 24, offset: n ? (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 18 : 0}];
        });
        mapElement(byId('cl-map-edges'), mapEdges, segments, drawMapEdge);
        mapElement(byId('cl-map-nodes'), mapNodes, nodes, drawMapNode);
        const svg = byId('cl-map-svg');
        svg.toggleAttribute('hidden', nodes.size === 0);
        mapHeight = Math.max(175, ...Array.from(nodes.values(), (item) => item.y + 66));
        updateMapScale();
        const labels = [];
        if (hidden) labels.push('Скрыто фильтром: ' + hidden);
        if (omittedCalls || omittedLegs) labels.push('По пределу карты скрыто: вызовов ' + omittedCalls + ', каналов ' + omittedLegs + '. Полный список в таблице.');
        setText(byId('cl-map-status'), [calls.length ? 'Показано вызовов: ' + (calls.length - omittedCalls)
            : liveCalls.size ? 'Подходящих вызовов нет.' : 'Сейчас нет активных вызовов.', ...labels].join(' · '));
        if (focused && document.activeElement === document.body) {
            (mapNodes.get(focused)?.element || mapEdges.get(focused)?.element || byId('cl-map-scroll')).focus({preventScroll: true});
        }
    }

    function updateMapScale() {
        const svg = byId('cl-map-svg');
        svg.setAttribute('viewBox', '0 0 948 ' + mapHeight);
        svg.setAttribute('width', String(Math.round(948 * mapZoom)));
        svg.setAttribute('height', String(Math.round(mapHeight * mapZoom)));
        setText(byId('cl-map-scale'), Math.round(mapZoom * 100) + '%');
        byId('cl-map-out').disabled = mapZoom <= .75;
        byId('cl-map-in').disabled = mapZoom >= 1.75;
    }

    function setMonitorMode(view) {
        preferences.view = view;
        byId('cl-live-table').hidden = view !== 'table';
        byId('cl-live-map').hidden = view !== 'map';
        byId('cl-mode-table').setAttribute('aria-pressed', String(view === 'table'));
        byId('cl-mode-map').setAttribute('aria-pressed', String(view === 'map'));
        if (paintedState === 'ready') renderCurrentCalls();
    }

    function extensionState(hint, entries, connected) {
        const flags = hint > 0 ? hint : 0;
        const hasRing = Boolean(flags & 8) || entries.some((channel) => channel.state === 'ringing');
        const hasBridge = entries.some((channel) => connected.has(channel.id));
        const hasHold = Boolean(flags & 16) || entries.some((channel) => channel.held || connected.get(channel.id) === 'held');
        const inUse = Boolean(flags & 3) || entries.some((channel) => channel.state === 'up');

        if (hasHold) return [hasRing ? 'Удержание, второй вызов' : 'Удержание', 'wait', true];
        if (hasBridge && hasRing) return ['В разговоре, второй вызов', 'ok', true];
        if (hasBridge) return ['В разговоре', 'ok', true];
        if (entries.some((channel) => /off\s?hook/.test(channel.state))) return ['Снята трубка', 'wait', true];
        if (hasRing && inUse) return ['Занят, второй вызов', 'wait', true];
        if (hasRing) return ['Звонит', 'wait', true];
        if (entries.some((channel) => ['dialing', 'ring', 'pre-ring'].includes(channel.state))) return ['Дозвон', 'wait', true];
        if (inUse || entries.length) return ['Занят', 'wait', true];
        if (flags & 4) return ['Недоступен', 'danger', false];
        if (hint === 0) return ['Свободен', 'neutral', false];
        return ['Нет сигнала', 'neutral', false];
    }

    function apiUrl(command) {
        const url = new URL((window.FreePBX && window.FreePBX.ajaxurl) || 'ajax.php', window.location.href);
        url.searchParams.set('module', 'calllive');
        url.searchParams.set('command', command);
        return url;
    }

    function onOff(value, on = 'Включено', off = 'Выключено') {
        if (value === null || value === undefined) return unknown;
        if (/^(yes|on|1|true|enabled)$/i.test(String(value))) return on;
        return /^(no|off|0|false|disabled)?$/i.test(String(value)) ? off : unknown;
    }

    function forwarding(value) {
        return value === '' ? 'Выключена' : value;
    }

    function detailCard(title, fields) {
        const card = node('article', '', 'cl-detail-leg');
        card.appendChild(node('h3', title));
        card.appendChild(detailFields(fields));
        return card;
    }

    function sipFields(endpoint) {
        const states = {
            'Not in use': 'Свободен', 'In use': 'Используется', Unavailable: 'Недоступен',
            Busy: 'Занят', Ringing: 'Звонит', 'On Hold': 'Удержание', Unknown: 'Неизвестно',
            Unmonitored: 'Без контроля доступности',
        };
        const aors = endpoint.aor_details || [];
        const contacts = aors.flatMap((aor) => aor.contacts || []);
        return [
            ['Состояние Asterisk', states[endpoint.state] || endpoint.state],
            ['Адрес', Array.from(new Set(contacts)).join(', ') || [endpoint.ip, endpoint.port].filter(Boolean).join(':')],
            ['Транспорт', endpoint.transport],
            ['Кодеки', endpoint.codecs],
            ['Контекст', endpoint.context],
            ['AoR', endpoint.aors],
            ['Регистрации по AoR', aors.filter((aor) => aor.registered != null)
                .map((aor) => aor.name + ' · ' + aor.registered).join(', ')],
            ['Проверка доступности', aors.filter((aor) => aor.qualify != null)
                .map((aor) => aor.name + ' · ' + (Number(aor.qualify) > 0 ? aor.qualify + ' с' : 'Выключена')).join(', ')],
            ['DTMF', endpoint.dtmf],
            ['Шифрование медиа', endpoint.encryption],
            ['Прямое медиа', onOff(endpoint.direct_media)],
            ['SIP-устройство', endpoint.agent],
        ];
    }

    function renderEntityDetail(selection, result) {
        const body = byId('cl-entity-legs');
        const status = byId('cl-entity-status');
        if (result.state !== 'ready') {
            status.textContent = result.state === 'missing' ? 'Запись отсутствует в справочнике.'
                : 'Дополнительные сведения временно недоступны.';
            return;
        }
        status.textContent = 'Сведения получены в ' + new Date().toLocaleTimeString('ru-RU');
        const entry = result.entry;
        const signature = JSON.stringify(result);
        if (selection.signature === signature) return;
        selection.signature = signature;
        body.textContent = '';
        if (selection.kind === 'extension') {
            const features = result.features || {};
            const follow = {DIRECT: 'Включён', EXTENSION: 'Выключен', '': 'Не настроен'}[features.followme];
            body.appendChild(detailCard('Услуги номера', [
                ['DND в АТС', onOff(features.DND, 'Включён', 'Выключен')],
                ['FWD для всех вызовов', forwarding(features.CF)],
                ['FWD при занятости', forwarding(features.CFB)],
                ['FWD при неответе или недоступности', forwarding(features.CFU)],
                ['Ожидание второго вызова', onOff(features.CW)],
                ['Follow Me', follow],
                ['Номера Follow Me', features.followme_list],
            ]));
            body.appendChild(detailCard('Настройки FreePBX', [
                ['Исходящий Caller ID', entry.outboundcid],
                ['Голосовая почта', entry.voicemail === 'novm' || entry.voicemail === '' ? 'Не настроена' : entry.voicemail],
                ['Время дозвона', Number(entry.ringtimer) > 0 ? entry.ringtimer + ' с'
                    : entry.ringtimer === 0 || entry.ringtimer === '0' || entry.ringtimer === '' ? 'По умолчанию' : null],
            ]));
            for (const device of result.devices || []) {
                body.appendChild(detailCard('Устройство ' + device.id, [
                    ['Описание', device.description],
                    ['Тип', techName(device.tech)],
                    ['Привязка', {fixed: 'Постоянная', adhoc: 'Динамическая'}[device.devicetype] || device.devicetype],
                    ['Набор', device.dial],
                    ...sipFields(device.endpoint || {}),
                ]));
            }
        } else {
            body.appendChild(detailCard('Настройки транка', [
                ['Тип', techName(entry.tech)],
                ['Endpoint / peer', entry.channelid],
                ['Разрешён в FreePBX', onOff(entry.disabled, 'Нет', 'Да')],
                ['Лимит каналов', Number(entry.maxchans) > 0 ? String(entry.maxchans)
                    : entry.maxchans === 0 || entry.maxchans === '0' || entry.maxchans === '' ? 'Не задан' : null],
                ['Исходящий Caller ID', entry.outcid],
                ['Префикс набора', entry.dialoutprefix],
                ['Провайдер', entry.provider],
                ['Входящий контекст', entry.usercontext],
                ['Переход к следующему транку', onOff(entry.continue)],
                ['Исходящие маршруты', (result.routes || []).map((route) => route.name).filter(Boolean).join(', ') || 'Не назначены'],
            ]));
            if (['PJSIP', 'SIP'].includes(techName(entry.tech))) {
                const settings = result.settings || {};
                body.appendChild(detailCard('Сигнализация', [
                    ['Сервер SIP', [settings.sip_server, settings.sip_server_port].filter(Boolean).join(':')],
                    ['Режим регистрации', {send: 'Исходящая', receive: 'Входящая', none: 'Без регистрации'}[settings.registration]],
                    ['Исходящая регистрация', result.registration],
                    ...sipFields(result.endpoint || {}),
                ]));
            }
        }
    }

    function renderEntityLive() {
        if (!selectedEntity) return;
        const entry = liveEntities.get(selectedEntity.key);
        const summary = entry ? entry.state[0] + ' · Каналов ' + (entry.countKnown ? entry.channels.length : unknown)
            + (entry.channels.length ? ' · ' + entry.channels.map((channel) => channel.name).join(', ') : '')
            : 'Текущие каналы недоступны.';
        setText(byId('cl-entity-live'), summary);
        const channelIds = new Set(entry ? entry.channels.map(({id}) => id) : []);
        const calls = [...liveCalls.values()].filter(({group}) => group.channels.some((id) => channelIds.has(id)));
        const entries = calls.map(({key, people, group}) => [key, people.map(({channel}) => channel.name).join(' · ')
            + ' · ' + (phases[group.phase] || phases.unknown)[0]]);
        const signature = JSON.stringify(entries);
        if (selectedEntity.callsSignature === signature) return;
        selectedEntity.callsSignature = signature;
        const list = byId('cl-entity-call-list');
        const focused = document.activeElement?.dataset.clCall;
        list.replaceChildren(...entries.map(([key, label]) => {
            const item = node('li');
            item.appendChild(callButton(key, label));
            return item;
        }));
        byId('cl-entity-calls').hidden = !entries.length;
        if (focused && document.activeElement === document.body) {
            (Array.from(list.querySelectorAll('button')).find((button) => button.dataset.clCall === focused)
                || entityDialog.querySelector('.cl-detail-close')).focus({preventScroll: true});
        }
    }

    async function refreshEntity(signal) {
        const selection = selectedEntity;
        if (!selection) return false;
        const result = await apiRead(selection.kind, {id: selection.id}, signal, 4500);
        if (selection === selectedEntity && !signal.aborted) renderEntityDetail(selection, result);
        return result.state !== 'missing';
    }

    function openEntity(key, trigger) {
        const entry = liveEntities.get(key);
        if (!entry || accessDenied) return;
        const {kind, id, label} = entry;
        entityTrigger = trigger;
        selectedEntity = {kind, id, key, signature: ''};
        setText(byId('cl-entity-title'), (kind === 'trunk' ? 'Транк ' : 'Внутренний номер ') + label);
        byId('cl-entity-legs').replaceChildren();
        setText(byId('cl-entity-status'), 'Загрузка сведений…');
        renderEntityLive();
        entityDialog.showModal();
        entityPoll.start();
    }

    function entityRow({key, label, detail, state, channels, countKnown}) {
        const row = node('tr', '', 'cl-call-open');
        row.dataset.clEntity = key;
        const name = node('div', '', 'cl-participant');
        const button = node('button', label, 'cl-detail-link cl-entity-link');
        button.type = 'button';
        button.dataset.clEntity = key;
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-controls', 'cl-entity');
        name.appendChild(button);
        if (detail) name.appendChild(node('small', detail));
        cell(row, name);
        cell(row, badge(state[0], state[1]));
        cell(row, countKnown ? String(channels.length) : unknown, 'cl-time');
        return row;
    }

    function renderExtensions() {
        const search = byId('cl-search').value.trim().toLocaleLowerCase();
        const filtered = extensions.filter(({label, detail}) => (label + ' ' + detail).toLocaleLowerCase().includes(search));
        for (const {key} of extensions) entityButtons.delete(key);
        const message = search && extensions.length ? 'Номера по этому запросу не найдены.'
            : inventory ? 'Нет внутренних номеров в справочнике.' : 'Внутренние номера не загружены.';
        liveTable('cl-extensions', filtered, 3, message, entityRow);
    }

    function liveEntity(kind, id, label, detail, state, channels, countKnown = true) {
        const key = kind + ':' + id;
        const entry = {key, kind, id, label, detail, state, channels, countKnown,
            signature: JSON.stringify([label, detail, state, countKnown, channels.length])};
        liveEntities.set(key, entry);
        return entry;
    }

    function initializeDates(day) {
        if (pbxDatesInitialized || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
        pbxDatesInitialized = true;
        const prior = new Date(day + 'T12:00:00');
        prior.setDate(prior.getDate() - 6);
        for (const [view, start] of [['history', day], ['statistics', localDate(prior)]]) {
            if (byId('cl-' + view + '-form').dataset.edited) continue;
            const from = byId('cl-' + view + '-from');
            const to = byId('cl-' + view + '-to');
            const changed = from.value !== start || to.value !== day;
            from.value = start;
            to.value = day;
            if (changed && currentView === view) {
                if (view === 'history') loadHistory();
                else loadStatistics();
            }
        }
    }

    function paint(data) {
        const usable = data.state === 'ready';
        const incompatible = usable && data.required_collector_version && data.collector_version !== data.required_collector_version;
        const [label, tone, explanation] = health[incompatible ? 'incompatible' : data.state] || health.collector_unavailable;
        setText(byId('cl-status'), label);
        byId('cl-status').dataset.tone = tone;
        const details = [explanation];
        if (inventoryError && !accessDenied) details.push('Справочник FreePBX временно недоступен.');
        if (data.journal?.storage_error) details.push('История не сохраняется. Проверьте диск и права каталога /var/lib/freepbx-calllive.');
        if (data.journal?.capacity_exceeded || data.journal?.capacity_drops) details.push('Достигнут предел хранения истории. Часть вызовов могла не сохраниться.');
        const daily = data.daily;
        if (daily) initializeDates(daily.date);
        if (daily?.storage_error) details.push('Суточные счётчики пока сохраняются только в памяти.');
        const day = daily?.date ? daily.date.split('-').reverse().join('.') : '';
        setText(byId('cl-daily-date'), day ? 'За сутки ' + day + ' по времени АТС' : 'За сутки по времени АТС');
        setText(byId('cl-daily-peak'), measure(daily?.peak));
        setText(byId('cl-daily-longest'), formatDuration(daily?.longest));
        showMessage('cl-notice', details.filter(Boolean).join(' '));
        setText(byId('cl-updated'), lastSnapshotAt === null ? ''
            : (usable ? 'Снимок ' : 'Последний снимок ') + timeLabel(lastSnapshotAt) + ' · ' + Math.floor(knownSnapshotAge()) + ' с');

        if (!usable) {
            if (paintedState !== data.state) {
                for (const id of ['cl-count-connections', 'cl-count-trunks', 'cl-count-extensions']) setText(byId(id), unknown);
                callButtons.clear();
                entityButtons.clear();
                liveTables.clear();
                table('cl-calls', [], 5, 'Текущие вызовы недоступны.');
                table('cl-trunks', [], 3, 'Текущая загрузка транков недоступна.');
                table('cl-extensions', [], 3, 'Текущие состояния номеров недоступны.');
                clearMap();
                liveCalls.clear();
                liveEntities.clear();
                extensions = [];
                if (selectedCall) renderCallDetail(data);
                renderEntityLive();
            }
            paintedState = data.state;
            problems.clear();
            showMessage('cl-alerts', '');
            setText(byId('cl-map-status'), data.state === 'stale' ? 'Снимок устарел.' : 'Текущая карта недоступна.');
            return;
        }

        paintedState = 'ready';
        const lookup = buildLookups(inventory || {extensions: [], trunks: [], devices: []}, data.hints);
        const assigned = new Map();
        const byExtension = new Map();
        const byTrunk = new Map();
        for (const channel of data.channels) {
            const item = assign(channel, lookup);
            assigned.set(channel.id, item);
            if (item.extension) index(byExtension, String(item.extension.extension), channel);
            if (item.trunk) index(byTrunk, String(item.trunk.trunkid), channel);
        }
        if (data.thresholds) {
            if (JSON.stringify(data.thresholds) !== JSON.stringify(thresholds)) problems.clear();
            thresholds = data.thresholds;
        }
        updateProblems(data, assigned);

        const connected = new Map();
        let connections = 0;
        liveCalls = new Map();
        for (const group of data.groups) {
            const isConnected = connectedPhases.has(group.phase);
            if (isConnected) {
                connections++;
                for (const id of group.channels) connected.set(id, group.phase);
            }
            const people = group.channels.map((id) => assigned.get(id)).filter(Boolean);
            if (!people.length) continue;
            const key = callKey(group);
            const activeProblems = (problems.get(key) || []).filter((problem) => problem.active);
            const quality = isConnected ? callQuality(people, group.channels.length) : null;
            // Keep the row when only its age or the underlying RTP counters have changed.
            const signature = JSON.stringify([group.phase, quality, activeProblems.map(({label}) => label),
                people.map(({channel, extension, trunk, ambiguous}) => [channel.name, channel.caller, channel.caller_name,
                    channel.connected, channel.direction, channel.dialed, extension, trunk, ambiguous])]);
            liveCalls.set(key, {key, group, people, activeProblems, quality, signature, age: group.age});
        }
        setText(byId('cl-count-connections'), String(connections));
        setText(byId('cl-count-trunks'), inventory ? String(byTrunk.size) : unknown);
        if (selectedCall) renderCallDetail(data, assigned);

        liveEntities = new Map();
        const trunkRows = (inventory ? inventory.trunks : []).map((trunk) => {
            const id = String(trunk.trunkid);
            const channels = Array.from(byTrunk.get(id) || []);
            const key = dialKey(techName(trunk.tech) + '/' + trunk.channelid);
            const ambiguous = key && (lookup.trunks.get(key).size > 1
                || lookup.hintDevices.has(key) || lookup.fixedDevices.has(key));
            const state = channels.length ? ['Используется', 'ok'] : !key ? ['Вне сопоставления', 'neutral']
                : ambiguous ? ['Неоднозначное сопоставление', 'wait']
                : trunk.disabled === 'on' ? ['Отключён в настройках', 'neutral'] : ['0 сопоставленных каналов', 'neutral'];
            return liveEntity('trunk', id, trunkName(trunk), techName(trunk.tech) + '/' + trunk.channelid,
                state, channels, Boolean(key && !ambiguous));
        });
        extensions = Array.from(lookup.numbers, ([ext, entry]) => {
            const channels = Array.from(byExtension.get(ext) || []);
            const state = extensionState(lookup.states.get(ext), channels, connected);
            return liveEntity('extension', ext, ext, entry.name || '', state, channels);
        });
        setText(byId('cl-count-extensions'), inventory ? String(extensions.filter(({state}) => state[2]).length) : unknown);
        renderEntityLive();

        if (currentView === 'monitor') {
            const focused = document.activeElement?.dataset.clEntity;
            entityButtons.clear();
            liveTable('cl-trunks', trunkRows, 3, inventory ? 'Нет транков в справочнике.' : 'Транки не загружены.', entityRow);
            renderExtensions();
            renderCurrentCalls();
            if (focused && document.activeElement === document.body) {
                (entityButtons.get(focused) || byId(focused.startsWith('trunk:') ? 'cl-trunks-title' : 'cl-extensions-title'))
                    .focus({preventScroll: true});
            }
        }
    }

    function clearMap() {
        byId('cl-map-edges').replaceChildren();
        byId('cl-map-nodes').replaceChildren();
        byId('cl-map-svg').setAttribute('hidden', '');
        mapEdges.clear();
        mapNodes.clear();
        mapSlots.clear();
    }

    function snapshotAge(data, response) {
        const serverDate = Date.parse(response.headers.get('Date'));
        const now = Number.isFinite(serverDate) ? serverDate : Date.now();
        return Number.isFinite(data.updated_at) ? Math.abs(now / 1000 - data.updated_at) : null;
    }

    function knownSnapshotAge() {
        return lastSnapshotAge + (performance.now() - lastSnapshotCheck) / 1000;
    }

    async function refreshSnapshot(signal) {
        const includeInventory = Date.now() - inventoryChecked >= (inventoryError ? 5000 : 30000);
        let age = null;
        const data = await apiRead('snapshot', {inventory: includeInventory ? '1' : null}, signal, 4500,
            (body, response) => {
                age = snapshotAge(body, response);
                if (age > 18 && body.state === 'ready') body.state = 'stale';
            });
        if (signal.aborted) return;
        if (includeInventory) {
            inventoryChecked = Date.now();
            inventoryError = Boolean(data.inventory_error);
            if (data.inventory) inventory = data.inventory;
            if (currentView === 'statistics' && statisticDays.length) renderTrunkPeaks();
        }
        if (Number.isFinite(data.updated_at)) {
            if (lastSnapshotAt !== data.updated_at) receivedAt = performance.now();
            lastSnapshotAt = data.updated_at;
            lastSnapshotAge = age;
            lastSnapshotCheck = performance.now();
        }
        if (data.state === 'ready' && (!Array.isArray(data.groups) || !Array.isArray(data.channels) || !Array.isArray(data.hints))) {
            data.state = 'collector_unavailable';
        }
        if (data.state === 'collector_unavailable' && lastSnapshotAt !== null
            && knownSnapshotAge() > 18) data.state = 'stale';
        snapshot = data;
        paint(data);
    }

    function restoreFocus(trigger, alternative, fallback) {
        if (accessDenied) return;
        const mapKey = trigger?.dataset.mapKey;
        const mapControl = mapKey && (mapNodes.get(mapKey)?.element || mapEdges.get(mapKey)?.element);
        const target = [trigger, mapControl, alternative, byId(fallback)].find((element) =>
            element?.isConnected && !element.closest('[hidden]'));
        target?.focus({preventScroll: true});
    }

    detailDialog.addEventListener('close', () => {
        const trigger = callTrigger;
        const alternative = currentView === 'history' ? historyButtons.get(selectedCall) : callButtons.get(selectedCall);
        callTrigger = null;
        selectedCall = '';
        detailSignature = '';
        lastCall = null;
        byId('cl-detail-legs').replaceChildren();
        byId('cl-detail-quality').replaceChildren();
        closeRecord();
        restoreFocus(trigger, alternative, currentView === 'history' ? 'cl-history-title'
            : preferences.view === 'map' ? 'cl-map-scroll' : 'cl-calls-title');
    });

    function closeEntity() {
        entityPoll.stop();
        selectedEntity = null;
        entityTrigger = null;
        byId('cl-entity-legs').replaceChildren();
        byId('cl-entity-call-list').replaceChildren();
        byId('cl-entity-calls').hidden = true;
    }

    entityDialog.addEventListener('close', () => {
        const selection = selectedEntity;
        const trigger = entityTrigger;
        closeEntity();
        if (selection) {
            const fallback = trigger?.dataset.mapKey ? 'cl-map-scroll'
                : selection.kind === 'trunk' ? 'cl-trunks-title' : 'cl-extensions-title';
            restoreFocus(trigger, entityButtons.get(selection.key), fallback);
        }
    });

    function localDate(date = new Date()) {
        return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    }

    function dateTime(timestamp) {
        return Number.isFinite(timestamp) ? new Date(timestamp * 1000).toLocaleString('ru-RU') : unknown;
    }

    function updateProblems(data, assigned) {
        if (data.state !== 'ready') {
            problems.clear();
            byId('cl-alerts').hidden = true;
            return;
        }
        const previous = problems;
        problems = new Map();
        for (const group of data.groups || []) {
            const key = callKey(group);
            const channels = group.channels.map((id) => assigned.get(id)?.channel).filter(Boolean);
            const measured = channels.map((c) => channelQuality(c.rtp)).filter(Boolean);
            const quality = measured.length ? Math.min(...measured.map((q) => q.score)) : null;
            const loss = measured.length ? Math.max(...measured.map((q) => q.loss)) : null;
            const candidates = [];
            if (connectedPhases.has(group.phase) && quality !== null && quality < thresholds.quality) candidates.push(['quality', 'Качество ' + quality + '%']);
            if (connectedPhases.has(group.phase) && loss !== null && loss > thresholds.loss) candidates.push(['loss', 'Потери ' + measure(loss, '%')]);
            if (['ringing', 'queue', 'waiting', 'parked'].includes(group.phase) && group.age >= thresholds.wait) candidates.push(['wait', 'Ожидание ' + formatDuration(group.age)]);
            const entries = candidates.map(([kind, label]) => {
                const old = (previous.get(key) || []).find((p) => p.kind === kind);
                const since = old ? old.since : data.updated_at;
                return {kind, label, since, active: data.updated_at - since >= thresholds.sustain};
            });
            if (entries.length) problems.set(key, entries);
        }
        const active = [...problems.values()].flat().filter((p) => p.active);
        showMessage('cl-alerts', active.length ? 'Проблемы в текущих вызовах: ' + active.map((p) => p.label).join(', ') + '.' : '');
    }

    async function requestJson(url, {signal, timeout = 6000, body, inspect} = {}) {
        if (accessDenied || signal?.aborted) throw new DOMException('Запрос отменён.', 'AbortError');
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal?.addEventListener('abort', abort, {once: true});
        const timer = window.setTimeout(abort, timeout);
        try {
            const response = await fetch(url, {
                mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
                method: body ? 'POST' : 'GET', body,
                headers: body ? {'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded'}
                    : {'Accept': 'application/json'},
            });
            if (signal?.aborted || accessDenied) throw new DOMException('Запрос отменён.', 'AbortError');
            if (response.status === 401 || response.status === 403
                || (response.redirected && response.headers.get('Content-Type')?.includes('text/html'))) {
                if (!body) denyAccess();
                throw new Error(body ? 'Нужны действующая сессия и полные права администратора. Обновите страницу.'
                    : 'Доступ завершён.');
            }
            if (!response.ok) throw new Error('Ошибка запроса к FreePBX.');
            const result = await response.json();
            if (signal?.aborted || accessDenied) throw new DOMException('Запрос отменён.', 'AbortError');
            if (!result || typeof result.state !== 'string') throw new Error('FreePBX вернула неожиданный ответ.');
            if (inspect) inspect(result, response);
            return result;
        } catch (error) {
            if (error.name === 'AbortError' && !signal?.aborted && !accessDenied) {
                throw new Error('Время ожидания ответа FreePBX истекло.');
            }
            if (error instanceof SyntaxError || error instanceof TypeError) throw new Error('Не удалось получить данные от FreePBX.');
            throw error;
        } finally {
            window.clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
        }
    }

    function apiRead(command, params, signal, timeout, inspect) {
        const url = apiUrl(command);
        for (const [key, value] of Object.entries(params)) if (value !== null && value !== undefined) url.searchParams.set(key, value);
        return requestJson(url, {signal, timeout, inspect});
    }

    function createPoll(interval, read, failed) {
        let active = false;
        let timer = null;
        let request = null;
        let resumePending = false;
        let failures = 0;

        function clearTimer() {
            if (timer !== null) window.clearTimeout(timer);
            timer = null;
        }

        function pause() {
            clearTimer();
            resumePending = false;
            request?.abort();
        }

        async function tick() {
            timer = null;
            if (!active || document.hidden || request || accessDenied) return;
            const controller = new AbortController();
            request = controller;
            try {
                const again = await read(controller.signal);
                if (!controller.signal.aborted) {
                    failures = 0;
                    if (again === false) active = false;
                }
            } catch (error) {
                if (!controller.signal.aborted && !accessDenied) {
                    failures = Math.min(failures + 1, 4);
                    failed(error);
                }
            } finally {
                request = null;
                if (active && !document.hidden && !accessDenied) {
                    const delay = resumePending ? 0 : Math.min(interval * 2 ** failures, Math.max(interval, 15000));
                    resumePending = false;
                    timer = window.setTimeout(tick, delay);
                }
            }
        }

        function wake() {
            if (!active || document.hidden || accessDenied) return;
            clearTimer();
            if (request) resumePending = request.signal.aborted;
            else tick();
        }

        return {wake, pause, start() { active = true; failures = 0; wake(); },
            stop() { active = false; pause(); }};
    }

    function viewRequest(name) {
        viewRequests.get(name)?.abort();
        if (accessDenied) return null;
        const request = new AbortController();
        viewRequests.set(name, request);
        return request;
    }

    function releaseViewRequest(name, request) {
        if (viewRequests.get(name) === request) viewRequests.delete(name);
    }

    function denyAccess() {
        if (accessDenied) return;
        accessDenied = true;
        snapshotPoll.stop();
        entityPoll.stop();
        recordPoll.stop();
        settingsRequest?.abort();
        for (const request of viewRequests.values()) request.abort();
        viewRequests.clear();
        snapshot = null;
        inventory = null;
        lastSnapshotAt = null;
        lastCall = null;
        closeRecord();
        closeEntity();
        if (detailDialog.open) detailDialog.close();
        if (entityDialog.open) entityDialog.close();
        for (const id of ['cl-detail-state', 'cl-detail-age', 'cl-detail-quality', 'cl-detail-legs',
            'cl-entity-title', 'cl-entity-live', 'cl-entity-status', 'cl-history', 'cl-statistics',
            'cl-trunk-peaks', 'cl-load-chart', 'cl-hour-chart', 'cl-diagnostics-fields', 'cl-stat-day']) {
            byId(id).replaceChildren();
        }
        historyRecords = [];
        historyCursor = null;
        historyButtons.clear();
        statisticsData = {};
        statisticDays = [];
        root.dataset.csrf = '';
        byId('cl-stat-metrics').hidden = true;
        byId('cl-update').hidden = true;
        byId('cl-update-command').value = '';
        byId('cl-history-more').hidden = true;
        for (const id of ['cl-search', 'cl-history-search']) byId(id).value = '';
        for (const name of ['history', 'statistics', 'diagnostics']) setText(byId('cl-' + name + '-status'), 'Доступ завершён.');
        paint({state: 'access_denied'});
    }

    function closeRecord() {
        recordPoll.stop();
        recordSelection = null;
        shownRecord = null;
        selectedEvent = null;
        byId('cl-insights').hidden = true;
        byId('cl-record-review').hidden = true;
        byId('cl-clear-marker').hidden = true;
        byId('cl-chart-selection').hidden = true;
        for (const id of ['cl-record-summary', 'cl-quality-explanation', 'cl-chart-channel', 'cl-quality-charts',
            'cl-chart-selection', 'cl-chart-note', 'cl-timeline', 'cl-record-notice']) byId(id).replaceChildren();
    }

    function openRecord(id, archived, trigger) {
        if (accessDenied) return;
        closeRecord();
        recordSelection = {id, archived, signature: ''};
        byId('cl-insights').hidden = false;
        setText(byId('cl-record-notice'), 'Загрузка сохранённых технических данных…');
        if (archived) {
            callTrigger = trigger;
            selectedCall = id;
            byId('cl-detail-legs').replaceChildren();
            setText(byId('cl-detail-quality'), '');
            setText(byId('cl-detail-age'), '');
            setText(byId('cl-detail-state'), 'История разговора');
            detailDialog.showModal();
        }
        recordPoll.start();
    }

    async function refreshRecord(signal) {
        const selection = recordSelection;
        if (!selection) return false;
        const result = await apiRead('call', {id: selection.id}, signal, 4500);
        if (selection !== recordSelection || signal.aborted) return;
        if (result.state !== 'ready') {
            setText(byId('cl-record-notice'), selection.archived
                ? 'Запись недоступна. Возможно, истёк срок хранения.'
                : 'Ожидание записи разговора. Последние полученные данные остаются в окне.');
            return !selection.archived;
        }
        const record = result.record;
        const signature = JSON.stringify(record);
        if (selection.signature !== signature) {
            selection.signature = signature;
            shownRecord = record;
            renderRecord(record);
        } else {
            setText(byId('cl-record-notice'), selection.notice);
        }
        selection.finished = record.status !== 'active';
        return !selection.finished;
    }

    const eventNames = {
        start: ['Начало наблюдения вызова'], observed: ['Вызов уже существовал при подключении сборщика'], channel: ['Создан канал'],
        dialbegin: ['Начало дозвона', 'ring'], dialend: ['Результат дозвона'], ringing: ['Дозвон', 'ring'], connected: ['Разговор', 'answer'],
        held: ['Удержание', 'hold'], hold: ['Удержание', 'hold'], unhold: ['Снятие с удержания', 'answer'], conference: ['Групповое соединение', 'answer'],
        queue: ['В очереди', 'hold'], queuecallerjoin: ['Вход в очередь', 'hold'], queuecallerleave: ['Выход из очереди'],
        agentconnect: ['Соединение с оператором', 'answer'], agentcomplete: ['Завершение у оператора', 'end'],
        blindtransfer: ['Перевод без консультации', 'transfer'], attendedtransfer: ['Перевод с консультацией', 'transfer'],
        hangup: ['Завершён канал', 'end'], end: ['Вызов завершён', 'end'], gap: ['Потеряно наблюдение AMI', 'gap'], resumed: ['Наблюдение восстановлено', 'answer'],
        parked: ['Парковка', 'hold'], waiting: ['Ожидание', 'hold'], service: ['Сервис АТС'], setup: ['Создание соединения'],
    };

    const eventIcons = {
        note: ['neutral', 'M8 6h8M8 12h8M8 18h5'],
        ring: ['wait', 'M5 16h14l-2-3V9a5 5 0 0 0-10 0v4l-2 3Zm5 4h4'],
        answer: ['ok', 'm5 12 4 4L19 6'],
        hold: ['wait', 'M9 6v12m6-12v12'],
        transfer: ['accent', 'M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4'],
        end: ['neutral', 'M6 6h12v12H6Z'],
        gap: ['danger', 'M12 5v9m0 4v1'],
    };

    const recordStatuses = {
        active: 'Вызов ещё активен',
        completed: 'Разговор завершён. Данные сохранены.',
        interrupted: 'Наблюдение прервано. Данные сохранены.',
        unobserved_end: 'Завершение не наблюдалось. Данные сохранены.',
    };

    function updateTimelineSelection() {
        for (const button of byId('cl-timeline').querySelectorAll('button[data-event-key]')) {
            button.setAttribute('aria-pressed', String(Boolean(selectedEvent && selectedEvent.key === button.dataset.eventKey)));
        }
    }

    function selectTimelineEvent(event, label, key) {
        const channel = event.channel && shownRecord.channels.find((c) => c.name === event.channel);
        const measured = channel && shownRecord.samples.some((sample) => sample.channels.some((c) => c.id === channel.id));
        byId('cl-chart-channel').value = measured ? channel.id : '';
        selectedEvent = {at: event.at, label, key};
        updateTimelineSelection();
        renderQualityCharts();
        const title = byId('cl-chart-title');
        title.focus({preventScroll: true});
        title.scrollIntoView({block: 'nearest'});
    }

    function renderTimeline(record) {
        const hasSamples = record.samples.some(({at}) => Number.isFinite(at));
        const signature = JSON.stringify([hasSamples, record.answered_at, record.timeline]);
        if (recordSelection.timelineSignature === signature) return;
        recordSelection.timelineSignature = signature;
        const timeline = byId('cl-timeline');
        const scrollTop = timeline.scrollTop;
        const active = document.activeElement;
        const focusedKey = active && active.dataset && active.dataset.eventKey;
        let focused = null;
        const duplicates = new Map();
        timeline.textContent = '';
        for (const event of record.timeline) {
            const entryType = eventNames[event.kind];
            const [name, style = 'note'] = Array.isArray(entryType) ? entryType : [event.kind || 'Событие'];
            const label = event.kind === 'connected' && event.at === record.answered_at ? 'Ответ на вызов'
                : event.kind === 'end' && event.result === 'interrupted' ? 'Наблюдение прервано'
                : event.kind === 'end' && event.result === 'unobserved_end' ? 'Последнее наблюдение' : name;
            const [tone, path] = eventIcons[style];
            const entry = node('li');
            const icon = node('span', '', 'cl-event-icon');
            icon.dataset.tone = tone;
            icon.setAttribute('aria-hidden', 'true');
            const graphic = svgNode('svg', {viewBox: '0 0 24 24', focusable: 'false'});
            graphic.appendChild(svgNode('path', {d: path}));
            icon.appendChild(graphic);
            entry.appendChild(icon);

            const hasTime = Number.isFinite(event.at);
            const interactive = hasSamples && hasTime;
            const card = node(interactive ? 'button' : 'div', '', 'cl-event-card');
            card.appendChild(node('strong', label));
            const time = hasTime ? timeLabel(event.at) : unknown;
            const stamp = node('time', time);
            if (hasTime) stamp.setAttribute('datetime', time);
            card.appendChild(stamp);
            const detail = [event.channel, event.queue && 'Очередь ' + event.queue,
                event.target, event.result, event.cause && 'Cause ' + event.cause, event.reason].filter(Boolean).join(' · ');
            if (detail) card.appendChild(node('span', detail, 'cl-event-detail'));
            if (interactive) {
                const eventId = JSON.stringify(event);
                const ordinal = (duplicates.get(eventId) || 0) + 1;
                duplicates.set(eventId, ordinal);
                const key = eventId + ':' + ordinal;
                card.type = 'button';
                card.dataset.eventKey = key;
                card.setAttribute('aria-controls', 'cl-quality-charts');
                card.setAttribute('aria-pressed', String(Boolean(selectedEvent && selectedEvent.key === key)));
                card.appendChild(node('span', 'К графикам', 'cl-event-action'));
                card.addEventListener('click', () => selectTimelineEvent(event, label, key));
                if (key === focusedKey) focused = card;
            }
            entry.appendChild(card);
            timeline.appendChild(entry);
        }
        timeline.scrollTop = scrollTop;
        if (focusedKey) (focused || byId('cl-timeline-title')).focus({preventScroll: true});
        if (!record.timeline.length) timeline.appendChild(node('li', 'События пока недоступны.', 'cl-event-empty'));
    }

    function renderRecord(record) {
        const endLabel = record.status === 'interrupted' || record.status === 'unobserved_end'
            ? ' · Последнее наблюдение: ' : ' · Завершение: ';
        byId('cl-record-summary').textContent = 'Начало: ' + dateTime(record.started_at)
            + ' · Ответ: ' + dateTime(record.answered_at) + endLabel + dateTime(record.ended_at)
            + ' · Наблюдаемый разговор: ' + formatDuration(Number.isFinite(record.talk_seconds) ? Math.floor(record.talk_seconds) : null)
            + (record.gap ? ' · Есть неполный период наблюдения.' : '');
        const quality = record.last_quality;
        const worst = record.worst_quality;
        byId('cl-quality-explanation').textContent = '';
        byId('cl-quality-explanation').appendChild(node('p',
            'Оценка = 100 × коэффициент потерь × коэффициент джиттера × коэффициент RTT. Берётся худший измеренный канал. '
            + 'Потери: 100% коэффициента до 0,1%, 0% при 10%; джиттер: до 20 мс / от 100 мс; RTT: до 150 мс / от 800 мс. '
            + 'Между границами коэффициент уменьшается линейно. Это расчётный показатель, а не MOS и не анализ слышимости речи.', 'cl-detail-note'));
        byId('cl-quality-explanation').appendChild(detailFields([
            ['Последнее качество', quality ? quality.score + '% · ' + timeLabel(quality.at) + (quality.partial ? ' · частичные данные' : '') : 'Недостаточно замеров'],
            ['Худшее качество', worst ? worst.score + '% · ' + timeLabel(worst.at) + (worst.partial ? ' · частичные данные' : '') : unknown],
            ['Покрытие последнего замера', quality ? quality.coverage[0] + ' из ' + quality.coverage[1] + ' каналов' : unknown],
        ]));
        const latest = record.samples.length ? record.samples[record.samples.length - 1] : null;
        if (latest) for (const q of latest.channels) {
            const channel = record.channels.find((c) => c.id === q.id);
            byId('cl-quality-explanation').appendChild(detailCard(channel ? channel.name : q.id, [
                ['Качество канала', q.score + '%' + (q.partial ? ' · частично' : '')],
                ['Потери', measure(q.loss, '%') + ' · множитель ' + measure(q.factors.loss)],
                ['Джиттер', measure(q.jitter, ' мс') + ' · множитель ' + measure(q.factors.jitter)],
                ['RTT', measure(q.rtt, ' мс') + ' · множитель ' + measure(q.factors.rtt)],
                ['Время замера', dateTime(q.sampled_at)],
            ]));
        }
        const selector = byId('cl-chart-channel');
        const channelOptions = record.channels.map(({id, name}) => [id, name]);
        const channelSignature = JSON.stringify(channelOptions);
        if (recordSelection.channelSignature !== channelSignature) {
            recordSelection.channelSignature = channelSignature;
            const old = selector.value;
            selector.replaceChildren(...[['', 'Худшие измерения всех каналов'], ...channelOptions].map(([value, name]) => {
                const option = node('option', name); option.value = value; return option;
            }));
            selector.value = record.channels.some((c) => c.id === old) ? old : '';
        }
        byId('cl-record-review').hidden = false;
        renderTimeline(record);
        renderQualityCharts();
        const causes = (record.causes || []).map((c) => c.channel + ': ' + c.code + ' ' + c.text);
        recordSelection.notice = [causes.length ? 'Причины завершения по Asterisk: ' + causes.join(', ') : '',
            record.status !== 'active' && !causes.length ? 'Причина завершения не получена от Asterisk.' : '',
            record.stale ? 'Последний снимок устарел, состояние вызова сейчас неизвестно.' : '',
            record.limited ? 'Длинная запись сокращена: на графике сохранены худшие точки соседних интервалов; часть ранних промежуточных событий опущена.' : '',
            record.gap ? 'Есть пропуск наблюдения; длительность и последовательность могут быть неполными.' : '',
        ].filter(Boolean).join(' ');
        setText(byId('cl-record-notice'), recordSelection.notice);
        if (record.status !== 'active' || recordSelection.archived) {
            setText(byId('cl-detail-state'), recordStatuses[record.status] || 'Состояние записи неизвестно');
            byId('cl-detail-age').textContent = (endLabel.includes('наблюдение') ? 'До последнего наблюдения ' : 'Весь вызов ')
                + formatDuration(Math.max(0, (record.ended_at || record.last_seen) - record.started_at));
            byId('cl-detail-quality').textContent = 'Качество ';
            byId('cl-detail-quality').appendChild(qualityBadge(quality));
            const lookup = buildLookups(inventory || {extensions: [], devices: [], trunks: []}, []);
            const legs = byId('cl-detail-legs'); legs.textContent = '';
            for (const c of record.channels) legs.appendChild(channelDetails(assign(c, lookup)));
        }
    }

    function svgNode(tag, attrs, value = '') {
        const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
        for (const [name, v] of Object.entries(attrs || {})) el.setAttribute(name, String(v));
        if (value) el.textContent = value;
        return el;
    }

    function lineChart(title, values, unit, fixedMax, gaps) {
        const box = node('figure', '', 'cl-chart');
        box.appendChild(node('figcaption', title));
        const known = values.filter((p) => Number.isFinite(p.value));
        if (!known.length) box.appendChild(node('p', 'Замеры недоступны', 'cl-detail-note'));
        if (!values.length) return box;
        const eventLabel = selectedEvent ? selectedEvent.label + ' · ' + timeLabel(selectedEvent.at) : '';
        const svg = svgNode('svg', {viewBox: '0 0 440 160', role: 'img', 'aria-label': [title, eventLabel].filter(Boolean).join(' · ')});
        const first = values[0].at;
        const last = values[values.length - 1].at;
        const minT = selectedEvent ? Math.min(first, selectedEvent.at) : first;
        const maxT = selectedEvent ? Math.max(last, selectedEvent.at) : last;
        const maximum = fixedMax || Math.max(1, ...known.map((p) => p.value)) * 1.1;
        const left = 56;
        const right = 422;
        const x = (t) => left + (t - minT) / Math.max(1, maxT - minT) * (right - left);
        const y = (v) => 130 - Math.min(maximum, v) / maximum * 105;
        for (const v of known.length ? [0, maximum / 2, maximum] : []) {
            svg.appendChild(svgNode('line', {x1: left, x2: right, y1: y(v), y2: y(v), class: 'cl-chart-rule'}));
            svg.appendChild(svgNode('text', {x: left - 5, y: y(v) + 4, 'text-anchor': 'end'}, detailNumber.format(v)));
        }
        if (selectedEvent) {
            const at = x(selectedEvent.at);
            const marker = svgNode('line', {x1: at, x2: at, y1: 22, y2: 132, class: 'cl-chart-event-marker', 'data-event-at': selectedEvent.at});
            marker.appendChild(svgNode('title', {}, eventLabel));
            svg.appendChild(marker);
        }
        let path = ''; let previous = null;
        for (const p of values) {
            if (!Number.isFinite(p.value)) { previous = null; continue; }
            const breakLine = !previous || p.at - previous.at > (shownRecord.sample_interval || 5) * 1.8
                || gaps.some((at) => at > previous.at && at <= p.at);
            path += (breakLine ? 'M' : 'L') + x(p.at).toFixed(2) + ',' + y(p.value).toFixed(2) + ' ';
            previous = p;
        }
        svg.appendChild(svgNode('path', {d: path, fill: 'none', class: 'cl-chart-series', 'stroke-width': 2}));
        for (const p of known) {
            const dot = svgNode('circle', {cx: x(p.at), cy: y(p.value), r: 2.5, class: 'cl-chart-point'});
            dot.appendChild(svgNode('title', {}, dateTime(p.at) + ': ' + measure(p.value, unit)));
            svg.appendChild(dot);
        }
        svg.appendChild(svgNode('text', {x: left, y: 151}, timeLabel(minT)));
        svg.appendChild(svgNode('text', {x: right, y: 151, 'text-anchor': 'end'}, timeLabel(maxT)));
        box.appendChild(svg);
        return box;
    }

    function renderQualityCharts() {
        if (!shownRecord) return;
        const selected = byId('cl-chart-channel').value;
        const gaps = shownRecord.timeline.filter(({kind}) => kind === 'gap' || kind === 'resumed').map(({at}) => at);
        const signature = JSON.stringify([selected, selectedEvent, shownRecord.sample_interval, shownRecord.samples, gaps]);
        if (recordSelection.chartSignature === signature) return;
        recordSelection.chartSignature = signature;
        const body = byId('cl-quality-charts'); body.replaceChildren();
        const selection = byId('cl-chart-selection');
        const message = selectedEvent ? 'Отметка · ' + timeLabel(selectedEvent.at) + ' · ' + selectedEvent.label : '';
        if (selection.textContent !== message) selection.textContent = message;
        selection.hidden = !selectedEvent;
        byId('cl-clear-marker').hidden = !selectedEvent;
        const metrics = [['score', 'Качество, %', '%', 100], ['loss', 'Потери пакетов, %', '%'],
            ['jitter', 'Джиттер на приёме, мс', ' мс'], ['rtt', 'RTT, мс', ' мс']];
        for (const [key, label, unit, max] of metrics) {
            const values = shownRecord.samples.filter(({at}) => Number.isFinite(at)).map((sample) => {
                const known = sample.channels.filter((c) => (!selected || c.id === selected) && Number.isFinite(c[key]));
                return {at: sample.at, value: known.length ? (key === 'score' ? Math.min : Math.max)(...known.map((c) => c[key])) : null};
            });
            body.appendChild(lineChart(label, values, unit, max, gaps));
        }
        byId('cl-chart-note').textContent = 'Точки — доступные замеры Asterisk, обычно раз в 5 секунд. Показатель потерь рассчитан из сообщённых счётчиков; это не измерение потерь между соседними точками. '
            + 'Пропуски замеров остаются пропусками. Интервал сохранения до ' + shownRecord.sample_interval + ' с. Наведите на точку для значения и времени.';
    }

    function historyParams(more) {
        return {from: byId('cl-history-from').value, to: byId('cl-history-to').value,
            search: byId('cl-history-search').value.trim(), problem: byId('cl-history-problem').checked ? '1' : '0',
            cursor: more ? historyCursor : null};
    }

    async function loadHistory(more = false) {
        if (more && !historyCursor) return;
        const request = viewRequest('history');
        if (!request) return;
        const params = historyParams(more);
        if (!more) {
            historyRecords = [];
            historyCursor = null;
            historyButtons.clear();
            byId('cl-history').replaceChildren();
        }
        setText(byId('cl-history-status'), 'Поиск…');
        byId('cl-history-more').hidden = true;
        try {
            const result = await apiRead('history', params, request.signal);
            if (request.signal.aborted) return;
            if (result.state !== 'ready') throw new Error('Укажите корректный диапазон дат до 31 дня.');
            const seen = new Set(historyRecords.map((record) => record.id));
            historyRecords.push(...result.records.filter((record) => !seen.has(record.id)));
            historyCursor = result.cursor;
            historyButtons.clear();
            const rows = historyRecords.map((record) => {
                const row = node('tr');
                cell(row, dateTime(record.started_at) + ' → ' + dateTime(record.ended_at));
                const people = node('div', '', 'cl-participant');
                const trigger = node('button', record.participants.join(' ↔ ') || 'Подробнее', 'cl-detail-link');
                trigger.type = 'button';
                trigger.setAttribute('aria-haspopup', 'dialog');
                trigger.setAttribute('aria-controls', 'cl-detail');
                trigger.addEventListener('click', () => openRecord(record.id, true, trigger));
                people.append(trigger, node('small', record.endpoints.join(', ')));
                historyButtons.set(record.id, trigger);
                cell(row, people);
                cell(row, formatDuration(record.talk_seconds) + ' / ' + formatDuration(record.duration));
                const scores = node('span', '', 'cl-history-quality');
                scores.append(qualityBadge(record.last_quality), node('span', '/'), qualityBadge(record.worst_quality));
                cell(row, scores);
                const state = record.answered ? 'С ответом' : 'Без подтверждённого ответа';
                const end = record.status === 'interrupted' ? ' · наблюдение прервано'
                    : record.status === 'unobserved_end' ? ' · отбой не наблюдался' : '';
                cell(row, state + end + (record.gap ? ' · неполные данные' : ''));
                return row;
            });
            table('cl-history', rows, 5, result.available ? 'За выбранный период вызовы не найдены.' : 'История недоступна.');
            setText(byId('cl-history-status'), !result.available ? 'Проверьте версию и работу сборщика.'
                : 'Показано: ' + historyRecords.length + '. ' + (result.partial ? 'Нажмите «Ещё вызовы», чтобы продолжить поиск.'
                    : 'Даты поиска по времени АТС, время событий по часам браузера.'));
        } catch (error) {
            if (!request.signal.aborted) setText(byId('cl-history-status'), error.message);
        } finally {
            if (!request.signal.aborted) byId('cl-history-more').hidden = !historyCursor;
            releaseViewRequest('history', request);
        }
    }

    function bars(title, entries) {
        const box = node('figure', '', 'cl-chart');
        box.appendChild(node('figcaption', title));
        if (!entries.some((entry) => Number.isFinite(entry.value))) {
            box.appendChild(node('p', 'Нет наблюдений', 'cl-detail-note'));
            return box;
        }
        const svg = svgNode('svg', {viewBox: '0 0 640 174', role: 'img', 'aria-label': title});
        const maximum = Math.max(1, ...entries.map((entry) => entry.value ?? 0));
        const width = 602 / entries.length;
        const labelsEvery = Math.ceil(entries.length / 14);
        entries.forEach(({label, value}, i) => {
            const known = Number.isFinite(value);
            const height = known ? Math.max(2, value / maximum * 116) : 1;
            const x = 20 + width * i;
            const bar = svgNode('rect', {x, y: 145 - height, width: Math.max(1, width - 5), height,
                class: known ? 'cl-chart-bar' : 'cl-chart-bar-missing'});
            bar.appendChild(svgNode('title', {}, label + ' · ' + (known ? value : 'нет наблюдения')));
            svg.appendChild(bar);
            const middle = x + (width - 5) / 2;
            if (i % labelsEvery === 0 || i === entries.length - 1) {
                svg.appendChild(svgNode('text', {x: middle, y: 162, 'text-anchor': 'middle'}, label));
            }
            if (known && entries.length <= 14) svg.appendChild(svgNode('text', {x: middle, y: 140 - height,
                'text-anchor': 'middle'}, String(value)));
        });
        box.appendChild(svg);
        return box;
    }

    function renderHours() {
        const day = byId('cl-stat-day').value;
        const stats = statisticsData[day];
        const values = Array.from({length: 24}, (_, index) => {
            const hour = String(index).padStart(2, '0');
            const slot = stats?.hours?.[hour];
            return {label: hour, value: observed(slot) ? slot.peak : null};
        });
        byId('cl-hour-chart').replaceChildren(bars('Пик разговоров по часам', values));
    }

    function observed(interval) {
        // A zero-second interval may contain the collector's first snapshot. A record-only
        // bucket with a count and no duration cannot prove zero concurrent calls.
        return Boolean(interval && Number.isFinite(interval.peak)
            && (interval.observed_seconds > 0 || interval.peak > 0 || interval.calls === undefined));
    }

    function daysBetween(from, to) {
        const days = [];
        const end = Date.parse(to + 'T00:00:00Z');
        for (let at = Date.parse(from + 'T00:00:00Z'); at <= end && days.length < 31; at += 86400000) {
            days.push(new Date(at).toISOString().slice(0, 10));
        }
        return days;
    }

    function renderTrunkPeaks() {
        const observedDays = Object.values(statisticsData).filter(observed);
        const lookup = inventory && buildLookups(inventory, snapshot?.hints || []);
        const rows = (inventory?.trunks || []).map((trunk) => {
            const key = dialKey(techName(trunk.tech) + '/' + trunk.channelid);
            const identifiable = key && lookup.trunks.get(key).size === 1
                && !lookup.hintDevices.has(key) && !lookup.fixedDevices.has(key);
            const peak = identifiable && observedDays.length
                ? Math.max(...observedDays.map((day) => day.endpoints?.[key] ?? 0)) : null;
            const row = node('tr');
            cell(row, trunkName(trunk));
            cell(row, measure(peak));
            return row;
        });
        table('cl-trunk-peaks', rows, 2, inventory ? 'Нет транков в справочнике.' : 'Справочник транков не загружен.');
    }

    function renderStatistics(result, from, to) {
        statisticsData = result.days;
        statisticDays = daysBetween(from, to);
        const peakSeries = [];
        let completed = 0;
        let answered = 0;
        let peak = null;
        let longest = null;
        const rows = statisticDays.map((day) => {
            const stats = result.days[day];
            const observedDay = observed(stats) || Object.values(stats?.hours || {}).some(observed);
            const dayPeak = observedDay && Number.isFinite(stats.peak) ? stats.peak : null;
            const dayLongest = observedDay && Number.isFinite(stats.longest) ? Math.floor(stats.longest) : null;
            completed += stats?.calls ?? 0;
            answered += stats?.answered ?? 0;
            if (dayPeak !== null) peak = Math.max(peak ?? 0, dayPeak);
            if (dayLongest !== null) longest = Math.max(longest ?? 0, dayLongest);
            peakSeries.push({label: day.slice(5).split('-').reverse().join('.'), value: dayPeak});
            const row = node('tr');
            cell(row, day);
            cell(row, stats ? (stats.calls ?? 0) + ' / ' + (stats.answered ?? 0) : unknown);
            cell(row, measure(dayPeak));
            cell(row, formatDuration(dayLongest));
            cell(row, observedDay && Number.isFinite(stats.observed_seconds)
                ? formatDuration(Math.floor(stats.observed_seconds)) : 'Нет наблюдения');
            return row;
        });
        table('cl-statistics', rows, 5, 'Наблюдений за выбранный период нет.');
        const hasCounts = Object.keys(result.days).length > 0;
        setText(byId('cl-stat-completed'), measure(hasCounts ? completed : null));
        setText(byId('cl-stat-answered'), hasCounts ? measure(answered) + (completed > 0 ? ' · ' + percent.format(answered / completed) : '') : unknown);
        setText(byId('cl-stat-peak'), measure(peak));
        setText(byId('cl-stat-longest'), formatDuration(longest));
        byId('cl-stat-metrics').hidden = false;
        const select = byId('cl-stat-day');
        const prior = select.value;
        select.replaceChildren(...statisticDays.map((day) => {
            const option = node('option', day); option.value = day; return option;
        }));
        const lastObserved = statisticDays.filter((day) => observed(result.days[day])).pop();
        select.value = statisticDays.includes(prior) ? prior : lastObserved || statisticDays[statisticDays.length - 1] || '';
        select.disabled = !statisticDays.length;
        byId('cl-load-chart').replaceChildren(bars('Пик разговоров по дням', peakSeries));
        renderHours();
        renderTrunkPeaks();
    }

    async function loadStatistics() {
        const request = viewRequest('statistics');
        if (!request) return;
        const from = byId('cl-statistics-from').value;
        const to = byId('cl-statistics-to').value;
        setText(byId('cl-statistics-status'), 'Загрузка…');
        try {
            const result = await apiRead('statistics', {from, to}, request.signal);
            if (request.signal.aborted) return;
            if (result.state !== 'ready') throw new Error(result.state === 'invalid' ? 'Укажите диапазон до 31 дня.'
                : 'Статистика пока недоступна. Проверьте версию и работу сборщика.');
            renderStatistics(result, from, to);
            setText(byId('cl-statistics-status'), 'Дни и часы по времени АТС. Снимок получен ' + dateTime(result.updated_at) + ' по часам браузера.');
        } catch (error) {
            if (!request.signal.aborted) setText(byId('cl-statistics-status'), error.message
                + (statisticDays.length ? ' Показаны результаты предыдущего запроса.' : ''));
        } finally {
            releaseViewRequest('statistics', request);
        }
    }

    function renderDiagnostics(data) {
        const runtime = data.runtime || {};
        const journal = data.journal || {};
        const [pbxStatus, , explanation] = health[data.pbx_state] || health.collector_unavailable;
        const compatibility = !data.collector_version ? 'Версия не определена' : data.compatible ? 'Совместим' : 'Требуется ' + data.required_collector_version;
        const status = journal.storage_error ? 'Ошибка записи'
            : data.journal_readable ? journal.storage_error === false || journal.storage_error === '' ? 'Чтение и запись доступны' : 'Читается, статус записи неизвестен'
                : 'Недоступна';
        byId('cl-diagnostics-fields').replaceChildren(
            detailCard('FreePBX и сборщик', [
                ['Модуль', data.module_version], ['Версия сборщика', data.collector_version], ['Совместимость', compatibility],
                ['Python', runtime.python], ['Время работы', formatDuration(runtime.uptime_seconds)],
            ]),
            detailCard('Связь с АТС', [
                ['Состояние', pbxStatus], ['Снимок', data.snapshot_readable ? 'Читается' : 'Недоступен'],
                ['Время свежего снимка', dateTime(data.updated_at)],
                ['Период замера RTP', measure(runtime.sample_interval, ' с')],
                ['Максимальная давность RTP', measure(runtime.media_max_age, ' с')],
            ]),
            detailCard('Журнал вызовов', [
                ['Состояние', status], ['Срок хранения', measure(journal.retention_days, ' дней')],
                ['Предел архива', measure(journal.max_mb, ' МиБ')],
                ['Пропущено по пределу хранения', measure(journal.capacity_drops)],
            ]),
            detailCard('Пороги уведомлений', [
                ['Качество ниже', measure(data.thresholds?.quality, '%')],
                ['Потери выше', measure(data.thresholds?.loss, '%')],
                ['Ожидание дольше', measure(data.thresholds?.wait, ' с')],
                ['Устойчивость проблемы', measure(data.thresholds?.sustain, ' с')],
            ]),
        );
        byId('cl-update').hidden = data.can_manage !== true;
        byId('cl-update-command').value = data.can_manage === true ? data.update_command || '' : '';
        if (data.can_manage === true) {
            for (const key of ['quality', 'loss', 'wait', 'sustain']) byId('cl-setting-' + key).value = data.thresholds?.[key] ?? '';
        }
        setText(byId('cl-diagnostics-status'), explanation || (data.compatible ? 'Проверка завершена.' : compatibility));
    }

    async function loadDiagnostics() {
        const request = viewRequest('diagnostics');
        if (!request) return;
        setText(byId('cl-diagnostics-status'), 'Проверка…');
        try {
            const result = await apiRead('diagnostics', {}, request.signal);
            if (request.signal.aborted) return;
            if (result.state !== 'ready') throw new Error('Диагностика недоступна.');
            renderDiagnostics(result);
        } catch (error) {
            if (request.signal.aborted) return;
            byId('cl-diagnostics-fields').replaceChildren();
            byId('cl-update').hidden = true;
            byId('cl-update-command').value = '';
            setText(byId('cl-diagnostics-status'), error.message);
        } finally {
            releaseViewRequest('diagnostics', request);
        }
    }

    async function saveThresholds(event) {
        event.preventDefault();
        if (settingsRequest || accessDenied || byId('cl-update').hidden) return;
        const status = byId('cl-settings-status');
        const body = new URLSearchParams({csrf: root.dataset.csrf || ''});
        for (const key of ['quality', 'loss', 'wait', 'sustain']) body.set(key, byId('cl-setting-' + key).value);
        const request = new AbortController();
        const button = byId('cl-threshold-form').querySelector('button[type="submit"]');
        settingsRequest = request;
        button.disabled = true;
        setText(status, 'Сохранение…');
        try {
            const result = await requestJson(apiUrl('settings'), {body, signal: request.signal});
            if (result.state !== 'ready') throw new Error('Проверьте диапазоны значений.');
            thresholds = result.thresholds;
            problems.clear();
            setText(status, 'Пороги сохранены для всех пользователей.');
            if (currentView === 'diagnostics') loadDiagnostics();
        } catch (error) {
            if (!request.signal.aborted) setText(status, error.message);
        } finally {
            settingsRequest = null;
            button.disabled = false;
        }
    }

    function readPreferences() {
        try {
            const saved = JSON.parse(localStorage.getItem(preferenceKey));
            return {theme: ['system', 'light', 'dark'].includes(saved?.theme) ? saved.theme : 'system',
                view: saved?.view === 'map' ? 'map' : 'table'};
        } catch (error) {
            return {theme: 'system', view: 'table'};
        }
    }

    function savePreferences() {
        try {
            localStorage.setItem(preferenceKey, JSON.stringify(preferences));
        } catch (error) {
            // The chosen theme and view still work for this tab.
        }
    }

    function applyTheme() {
        root.dataset.theme = preferences.theme === 'system' ? (systemTheme.matches ? 'dark' : 'light') : preferences.theme;
        byId('cl-theme').value = preferences.theme;
    }

    function updateFullscreen() {
        const active = document.fullscreenElement === root;
        const label = active ? 'Выйти из полноэкранного режима' : 'Полноэкранный режим';
        const control = byId('cl-fullscreen');
        control.setAttribute('aria-pressed', String(active));
        control.setAttribute('aria-label', label);
        control.title = label;
        showMessage('cl-display-notice', '');
    }

    async function toggleFullscreen() {
        try {
            if (document.fullscreenElement === root) await document.exitFullscreen();
            else await root.requestFullscreen();
        } catch (error) {
            showMessage('cl-display-notice', 'Браузер не переключил полноэкранный режим.');
        }
    }

    function selectView(name) {
        if (currentView === name) return;
        viewRequests.get(currentView)?.abort();
        currentView = name;
        for (const key of ['monitor', 'history', 'statistics', 'diagnostics']) byId('cl-view-' + key).hidden = name !== key;
        for (const button of root.querySelectorAll('[data-cl-view]')) {
            button.setAttribute('aria-pressed', String(button.dataset.clView === name));
        }
        if (name === 'monitor' && snapshot) paint(snapshot);
        if (name === 'history') loadHistory();
        if (name === 'statistics') loadStatistics();
        if (name === 'diagnostics') loadDiagnostics();
    }

    function openFromTrigger(trigger) {
        const control = trigger.matches('tr') ? trigger.querySelector('button') : trigger;
        if (trigger.dataset.clEntity) openEntity(trigger.dataset.clEntity, control);
        else openLiveCall(trigger.dataset.clCall, control);
    }

    const snapshotPoll = createPoll(1000, refreshSnapshot, () => {
        snapshot = null;
        paint({state: 'request_error'});
    });
    const entityPoll = createPoll(10000, refreshEntity, () => {
        setText(byId('cl-entity-status'), 'Не удалось обновить сведения. Показаны последние полученные данные.');
    });
    const recordPoll = createPoll(5000, refreshRecord, () => {
        setText(byId('cl-record-notice'), 'Не удалось обновить технические данные. Последние полученные данные остаются в окне.');
    });
    const polls = [snapshotPoll, entityPoll, recordPoll];

    const today = localDate();
    const week = new Date();
    week.setDate(week.getDate() - 6);
    byId('cl-history-from').value = today;
    byId('cl-history-to').value = today;
    byId('cl-statistics-from').value = localDate(week);
    byId('cl-statistics-to').value = today;
    for (const name of ['history', 'statistics']) byId('cl-' + name + '-form').addEventListener('input', (event) => {
        if (event.target.type === 'date') event.currentTarget.dataset.edited = 'true';
    });
    for (const button of root.querySelectorAll('[data-cl-view]')) button.addEventListener('click', () => selectView(button.dataset.clView));
    for (const mode of ['table', 'map']) byId('cl-mode-' + mode).addEventListener('click', () => {
        setMonitorMode(mode);
        savePreferences();
    });
    for (const [action, step] of [['out', -.25], ['in', .25], ['reset', 0]]) byId('cl-map-' + action).addEventListener('click', () => {
        mapZoom = step ? Math.min(1.75, Math.max(.75, mapZoom + step)) : 1;
        if (!step) byId('cl-map-scroll').scrollTo(0, 0);
        updateMapScale();
    });
    byId('cl-theme').addEventListener('change', (event) => {
        preferences.theme = event.target.value;
        applyTheme();
        savePreferences();
    });
    const handleSystemTheme = () => { if (preferences.theme === 'system') applyTheme(); };
    if (systemTheme.addEventListener) systemTheme.addEventListener('change', handleSystemTheme);
    else systemTheme.addListener(handleSystemTheme);
    byId('cl-fullscreen').hidden = !document.fullscreenEnabled || !root.requestFullscreen;
    byId('cl-fullscreen').addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', updateFullscreen);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            for (const poll of polls) poll.pause();
        } else if (!accessDenied) {
            if (snapshot?.state === 'ready' && lastSnapshotAt !== null && knownSnapshotAge() > 18) {
                snapshot = {...snapshot, state: 'stale'};
                paint(snapshot);
            }
            for (const poll of polls) poll.wake();
        }
    });
    root.addEventListener('click', (event) => {
        const trigger = event.target.closest('[data-cl-call], [data-cl-entity]');
        if (trigger) openFromTrigger(trigger);
    });
    byId('cl-map-svg').addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const trigger = event.target.closest('[role="button"]');
        if (trigger) {
            event.preventDefault();
            openFromTrigger(trigger);
        }
    });
    byId('cl-search').addEventListener('input', () => {
        if (paintedState === 'ready') renderExtensions();
    });
    byId('cl-history-form').addEventListener('submit', (event) => { event.preventDefault(); loadHistory(); });
    byId('cl-history-more').addEventListener('click', () => loadHistory(true));
    byId('cl-statistics-form').addEventListener('submit', (event) => { event.preventDefault(); loadStatistics(); });
    byId('cl-diagnostics-refresh').addEventListener('click', loadDiagnostics);
    byId('cl-chart-channel').addEventListener('change', renderQualityCharts);
    byId('cl-clear-marker').addEventListener('click', () => {
        selectedEvent = null;
        updateTimelineSelection();
        renderQualityCharts();
        byId('cl-chart-title').focus({preventScroll: true});
    });
    byId('cl-stat-day').addEventListener('change', renderHours);
    byId('cl-problem-filter').addEventListener('change', renderCurrentCalls);
    byId('cl-threshold-form').addEventListener('submit', saveThresholds);
    byId('cl-copy-update').addEventListener('click', async () => {
        const field = byId('cl-update-command');
        try {
            await navigator.clipboard.writeText(field.value);
            setText(byId('cl-settings-status'), 'Команда скопирована.');
        } catch (error) {
            field.focus();
            field.select();
            setText(byId('cl-settings-status'), 'Команда выделена. Нажмите Ctrl+C.');
        }
    });

    applyTheme();
    setMonitorMode(preferences.view);
    snapshotPoll.start();
})();
