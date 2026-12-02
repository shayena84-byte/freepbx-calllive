'use strict';

const day = '2026-12-02';
const priorDay = '2026-12-01';
const recordId = '20261202-000000000000000000000001';
const secondRecord = '20261202-000000000000000000000002';
const thresholds = {quality: 65, loss: 2, wait: 30, sustain: 0};
const sample = {score: 41, loss: 2, jitter: 41, rtt: 150, partial: false,
    factors: {loss: .8, jitter: .7, rtt: .9}};

function linearRtp(now, lossy) {
    return {sampled_at: now, rx_packets: 150, rx_lost: lossy ? 8 : 0,
        tx_packets: 155, tx_lost: 0, rx_jitter_ms: 20, rtt_ms: 150};
}

function channel(id, name, bridge, phase, extra = {}) {
    return {id, name, bridge, bridge_type: bridge ? 'simple_bridge' : '', linked: 'same-linkedid',
        state: phase, context: 'fixture', exten: '', app: 'dial', caller: '', caller_name: '',
        connected: '', direction: '', dialed: '', held: false, age: 48, ...extra};
}

function inventory(size = 5) {
    return {
        extensions: Array.from({length: size}, (_, i) => ({
            extension: String(201 + i), name: i === 0 ? '<b>Тест 201</b>' : 'Тест ' + (201 + i),
        })),
        devices: Array.from({length: size}, (_, i) => ({
            id: String(201 + i), user: String(201 + i), tech: 'pjsip', dial: 'PJSIP/' + (201 + i), devicetype: 'fixed',
        })),
        trunks: [{trunkid: '6', name: 'Тестовый транк', tech: 'pjsip', channelid: 'test-trunk', disabled: 'off'}],
    };
}

function snapshot(now, mode = 'normal') {
    const data = {
        schema: 1, state: 'ready', updated_at: now, collector_version: '15.0.8',
        required_collector_version: '15.0.8', module_version: '15.0.9', thresholds,
        daily: {date: day, peak: 12, longest: 3725},
        channels: [], hints: [], groups: [],
    };
    if (mode === 'empty') return data;
    data.channels = [
        channel('a', 'PJSIP/test-trunk-000001', 'one', 'up', {caller: '5550100', direction: 'in', rtp: linearRtp(now, true)}),
        channel('b', 'PJSIP/201-000002', 'one', 'up', {rtp: linearRtp(now, false)}),
        channel('c', 'PJSIP/202-000003', 'two', 'up'),
        channel('d', 'PJSIP/203-000004', 'two', 'up', {held: true}),
        channel('e', 'PJSIP/204-000005', '', 'ringing'),
        channel('f', 'PJSIP/unmapped-000006', '', 'ring'),
    ];
    data.groups = [
        {call_id: recordId, phase: 'connected', channels: ['a', 'b'], age: 48},
        {call_id: recordId, phase: 'held', channels: ['c', 'd'], age: 39},
        {call_id: secondRecord, phase: 'ringing', channels: ['e', 'f'], age: 15},
    ];
    if (mode === 'conference') {
        data.channels.push(channel('g', 'PJSIP/205-000007', 'one', 'up'));
        data.groups[0].channels.push('g');
        data.groups[0].phase = 'conference';
    } else if (mode === 'local') {
        data.channels[0].direction = 'out';
        data.channels.push(channel('local-1', 'Local/205@fixture-000008;1', 'one', 'up'),
            channel('local-2', 'Local/205@fixture-000008;2', 'two', 'up'));
        data.groups[0].channels.push(...data.groups[1].channels);
        data.groups[0].phase = 'conference';
        data.groups.splice(1, 1);
    }
    return data;
}

function busySnapshot(now, count) {
    const data = snapshot(now, 'empty');
    for (let i = 0; i < count; i++) {
        const one = 'leg-' + (i * 2);
        const two = 'leg-' + (i * 2 + 1);
        const bridge = 'bridge-' + i;
        const age = i + now % 660;
        data.channels.push(channel(one, 'PJSIP/' + (201 + i * 2) + '-000001', bridge, 'up',
            {age, rtp: linearRtp(now, (i + now) % 17 === 0)}));
        data.channels.push(channel(two, 'PJSIP/' + (202 + i * 2) + '-000002', bridge, 'up', {age}));
        data.groups.push({phase: 'connected', channels: [one, two], age});
    }
    return data;
}

function record(status = 'active') {
    const start = Date.parse(day + 'T09:00:00Z') / 1000;
    const times = [start, start + 5, start + 10, start + 15];
    const channels = snapshot(start).channels.slice(0, 2);
    const archived = status !== 'active';
    return {state: 'ready', record: {
        id: recordId, status, started_at: start, answered_at: times[1], last_seen: times[3],
        ended_at: archived ? times[3] : null, talk_seconds: 10, sample_interval: 5, channels, causes: [],
        timeline: [
            {kind: 'start', at: start},
            {kind: 'connected', at: times[1]},
            {kind: 'blindtransfer', at: times[2], channel: channels[0].name},
            ...(archived ? [{kind: 'end', at: times[3], result: status}] : []),
        ],
        samples: times.map((at, i) => ({at, channels: i === 1 ? [] : [{...sample, id: 'a', rtt: null, sampled_at: at}]})),
        last_quality: {...sample, at: times[3], coverage: [1, 2]}, worst_quality: {...sample, at: times[3], coverage: [1, 2]},
    }};
}

function history(cursor, search) {
    const r = record('completed').record;
    const common = {started_at: r.started_at, ended_at: r.ended_at, talk_seconds: 10, duration: 15,
        answered: true, endpoints: ['PJSIP/test-trunk'], last_quality: r.last_quality, worst_quality: r.worst_quality};
    return {state: 'ready', cursor: cursor ? null : 'next-page', available: true, records: [
        {...common, id: cursor ? secondRecord : recordId, participants: [cursor ? 'Страница 2' : search || '5550100', '201']},
    ]};
}

function statistics(now, from, to) {
    return {
        state: 'ready', updated_at: now, days: from <= day && to >= day ? {
            [day]: {hours: {'09': {peak: 0, observed_seconds: 20}, '11': {peak: 3, observed_seconds: 60}},
                peak: 3, longest: 56, calls: 4, answered: 3, observed_seconds: 80, endpoints: {'PJSIP/test-trunk': 2}},
        } : {},
    };
}

function diagnostics(admin, now) {
    return {state: 'ready', module_version: '15.0.9', collector_version: '15.0.8', required_collector_version: '15.0.8',
        compatible: true, pbx_state: 'ready', updated_at: now, snapshot_readable: true, journal_readable: true,
        journal: {retention_days: 30, max_mb: 512, storage_error: false, capacity_drops: 0},
        runtime: {python: '3.6.8', uptime_seconds: 500, sample_interval: 5, media_max_age: 15},
        thresholds, can_manage: admin, update_command: admin ? 'bash /fixture/update-root.sh' : null,
    };
}

module.exports = {day, priorDay, thresholds, inventory, snapshot, busySnapshot, record, history, statistics, diagnostics};
