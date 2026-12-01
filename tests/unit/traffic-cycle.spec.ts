import { createRequire } from 'node:module'
import { expect, test } from '@playwright/test'
import { compactReturnRoute, premiumRoute, returnRouteTime } from '../../src/utils/returnRouteDisplay'
import { ENHANCED_SETTINGS_GROUPS, settingGroup, THEME_FIELDS } from '../../src/utils/themeSettings'
import { trafficAccounting } from '../../src/utils/trafficAccounting'
import { changeTrafficReset, parseTrafficCycleConfig, readTrafficCounter, trafficByMode, trafficPeriod, trafficSnapshot } from '../../src/utils/trafficCycle'

const { Counter, configuration, period: serverPeriod } = createRequire(import.meta.url)('../../companion/enhanced-traffic-cycle/counter.cjs')
const A = '00000000-0000-4000-8000-000000000001'
const B = '00000000-0000-4000-8000-000000000002'
const C = '00000000-0000-4000-8000-000000000003'
const at = (s: string) => Date.parse(s)
const config = { [A]: { resetDay: 20 }, [B]: { resetDay: 12 }, [C]: { resetDay: 25 } }
const sample = (t: number, up: number, online = true) => ({ time: new Date(t).toISOString(), net_total_up: up, net_total_down: up * 2, online })
for (const [uuid, day] of [[A, 20], [B, 12], [C, 25]] as const) {
  test(`${day}th midnight resets only its node; new traffic resumes from zero`, () => {
    const now = at(`2026-11-${day}T00:00:00+08:00`)
    const c = new Counter()
    c.configure(config, now - 120000)
    for (const id of [A, B, C]) {
      c.observe(id, sample(now - 120000, 10 ** 12), now - 120000)
      c.observe(id, sample(now - 60000, 10 ** 12 + 725), now - 60000)
    }
    c.configure(config, now)
    expect(c.snapshot(uuid, now)).toMatchObject({ up: 0, down: 0, period: { start: now } })
    for (const id of [A, B, C].filter(id => id !== uuid))
      expect(c.snapshot(id, now).up).toBe(725)
    c.observe(uuid, sample(now + 1000, 10 ** 12 + 800), now + 1000)
    c.observe(uuid, sample(now + 61000, 10 ** 12 + 900), now + 61000)
    expect(c.snapshot(uuid, now + 61000)).toMatchObject({ up: 100, down: 200 })
  })
}
test('persistent restart recovers totals and last readings; changing A leaves B untouched', () => {
  const now = at('2026-11-21T00:00:00+08:00')
  const first = new Counter()
  first.configure(config, now)
  first.observe(A, sample(now, 1000), now)
  first.observe(A, sample(now + 60000, 1200), now + 60000)
  const next = new Counter(JSON.parse(JSON.stringify(first.state)))
  next.configure(config, now + 120000)
  next.observe(A, sample(now + 120000, 1250), now + 120000)
  expect(next.snapshot(A, now + 120000)).toMatchObject({ up: 250, down: 500 })
  next.configure({ ...config, [A]: { resetDay: 25 } }, now + 120000)
  expect(next.snapshot(A, now + 120000).up).toBe(0)
  expect(next.snapshot(B, now + 120000)).toEqual(first.snapshot(B, now + 120000))
})
test('expanding the configured set keeps the full existing row and starts only newly configured nodes', () => {
  const now = at('2026-11-15T00:00:00+08:00')
  const previous = new Counter()
  previous.configure({ [B]: config[B] }, now - 120000)
  previous.observe(B, sample(now - 120000, 100), now - 120000)
  previous.observe(B, sample(now - 60000, 125), now - 60000)
  const old = JSON.stringify(previous.state.nodes[B])
  const counter = new Counter(JSON.parse(JSON.stringify(previous.state)))
  counter.configure(config, now)
  expect(Object.keys(counter.state.nodes).sort()).toEqual([A, B, C])
  expect(JSON.stringify(counter.state.nodes[B])).toBe(old)
  for (const uuid of [A, C])
    expect(counter.snapshot(uuid, now)).toMatchObject({ up: 0, down: 0, startedAt: now, lastSampleAt: null })
})
test('Agent reset, wrap and implausible jump rebase; duplicates never double count', () => {
  const now = at('2026-11-21T00:00:00+08:00')
  const c = new Counter()
  c.configure(config, now)
  for (const [minute, value] of [[0, 1000], [1, 1200], [2, 5], [3, 25], [4, 10 ** 14], [5, 10 ** 14 + 100]])
    c.observe(A, sample(now + minute! * 60000, value!), now + minute! * 60000)
  c.observe(A, sample(now + 300000, 10 ** 14 + 100), now + 300000)
  c.observe(A, sample(now, 1), now + 300000)
  expect(c.snapshot(A, now + 300000)).toMatchObject({ up: 320, down: 640 })
})
test('offline within a cycle counts resumed delta; offline across reset rebases cleanly', () => {
  const start = at('2026-11-19T23:00:00+08:00')
  const c = new Counter()
  c.configure(config, start)
  c.observe(A, sample(start, 1000), start)
  c.observe(A, sample(start + 60000, 1100, false), start + 60000)
  c.observe(A, sample(start + 120000, 1300), start + 120000)
  expect(c.snapshot(A, start + 120000).up).toBe(300)
  const next = at('2026-11-20T01:00:00+08:00')
  c.configure(config, next)
  c.observe(A, sample(start, 1000), next)
  expect(c.snapshot(A, next).up).toBe(0)
  c.observe(A, sample(next, 9000), next)
  c.observe(A, sample(next + 60000, 9100), next + 60000)
  expect(c.snapshot(A, next + 60000).up).toBe(100)
})
for (const day of [12, 20, 25, 29, 30, 31]) {
  test(`client/server Shanghai midnight agreement ${day}`, () => {
    const t = at(`2026-10-${day}T00:00:00+08:00`)
    for (const delta of [-1, 0, 1])
      expect(trafficPeriod(day, t + delta)).toEqual(serverPeriod(day, t + delta))
    expect(trafficPeriod(day, t).start).toBe(t)
    expect(trafficPeriod(day, t - 1).end).toBe(t)
  })
}
for (const [day, date, end] of [
  [29, '2026-02-28', '2026-03-29'],
  [30, '2026-02-28', '2026-03-30'],
  [31, '2026-02-28', '2026-03-31'],
  [31, '2024-02-29', '2024-03-31'],
  [31, '2026-04-30', '2026-05-31'],
  [12, '2026-12-12', '2027-01-12'],
] as const) {
  test(`short-month / cross-year ${day} ${date}`, () => {
    const now = at(`${date}T00:00:00+08:00`)
    const expected = { start: now, end: at(`${end}T00:00:00+08:00`) }
    expect(trafficPeriod(day, now)).toEqual(expected)
    expect(serverPeriod(day, now)).toEqual(expected)
  })
}
test('selector updates only exact UUID and preserves other config', () => {
  const raw = changeTrafficReset(changeTrafficReset(undefined, A, 20), B, 12)
  const next = changeTrafficReset(raw, A, 25)
  expect(configuration(next)).toEqual({ [A]: { resetDay: 25 }, [B]: { resetDay: 12 } })
  expect(parseTrafficCycleConfig(changeTrafficReset(next, A, null)).document.nodes).toEqual({ [B]: { resetDay: 12 } })
  for (const bad of [0, 32, -1, 1.5, Number.NaN])
    expect(() => changeTrafficReset(raw, A, bad)).toThrow()
  expect(() => changeTrafficReset('{broken', A, 20)).toThrow()
})
for (const [mode, used] of [['up', 120], ['down', 200], ['min', 120], ['max', 200], ['sum', 320]] as const) {
  test(`original ${mode} quota definition and machine/cycle separation`, () => {
    const now = at('2026-11-21T00:00:00+08:00')
    const p = trafficPeriod(20, now)
    const raw = { version: 1, timeZone: 'Asia/Shanghai', nodes: { [A]: { resetDay: 20, period: p, asOf: now, startedAt: now, up: 120, down: 200 } } }
    const snap = readTrafficCounter(raw, A, 20, now)
    const native = Object.freeze({ net_total_up: 999999, net_total_down: 888888, traffic_limit: 1000, traffic_limit_type: mode })
    expect(trafficAccounting(native, 20, snap)).toMatchObject({ used, percentage: used / 10, remaining: 1000 - used, directionUp: 120, directionDown: 200, machineUp: 999999, machineDown: 888888 })
    expect(trafficByMode(120, 200, mode)).toBe(used)
    expect(snap.reason).toBe('从启用时开始统计')
    expect(trafficAccounting(native, 20, trafficSnapshot('error', p, now, 'offline plugin'))).toMatchObject({ label: '统计未连接', used: null, remaining: null, machineUp: 999999 })
  })
}
test('fresh zero is immediately usable; unlimited and exceeded quota still work', () => {
  const now = at('2026-11-20T00:00:00+08:00')
  const snapshot = { status: 'ready' as const, period: trafficPeriod(20, now), asOf: now, up: 0, down: 0, reason: 'new' }
  expect(trafficAccounting({ traffic_limit: 1000 }, 20, snapshot)).toMatchObject({ used: 0, remaining: 1000, percentage: 0 })
  expect(trafficAccounting({ traffic_limit: 0 }, 20, snapshot)).toMatchObject({ used: 0, remaining: null, percentage: null })
  expect(trafficAccounting({ traffic_limit: 1000 }, 20, { ...snapshot, up: 1100 })).toMatchObject({ used: 1100, remaining: 0, percentage: 100 })
})
// Existing unrelated candidate checks preserved.
test('five groups preserve every original field and expose the cycle only under nodes', () => {
  expect(ENHANCED_SETTINGS_GROUPS.map(g => g.label)).toEqual(['基础与首页', '节点与卡片', '线路与延迟', '外观与背景', '高级设置'])
  expect(settingGroup('trafficCycleConfig')).toBe('nodes')
  expect(new Set(THEME_FIELDS.map(f => f.key)).size).toBe(THEME_FIELDS.length)
  expect(settingGroup('returnRouteConfig')).toBe('routes')
  expect(settingGroup('exportSecondaryPassword')).toBe('advanced')
})
test('short return labels retain uncertainty rather than certifying GIA', () => {
  const row = { carrier: 'telecom', status: 'unknown', source: 'auto', label: 'CN2（GIA 候选，未认证）', at: null, detail: '' } as const
  expect(compactReturnRoute(row)).toBe('CN2GIA?')
  expect(compactReturnRoute({ ...row, status: 'expired' })).toBe('过期')
  expect(compactReturnRoute({ ...row, status: 'not-detected' })).toBe('未测')
})
test('manual labels are lossless, known aliases compact and candidate text never gains a premium icon', () => {
  const entry = { carrier: 'telecom', status: 'manual', source: 'manual', label: '管理员指定 & <线路>', at: null, detail: '' } as const
  expect(compactReturnRoute(entry)).toBe(entry.label)
  expect(compactReturnRoute({ ...entry, label: '不是 GIA（未认证）' })).toBe('不是 GIA（未认证）')
  expect(premiumRoute({ ...entry, label: '不是 GIA（未认证）' })).toBe(false)
  expect(premiumRoute({ ...entry, label: 'CN2GIA?' })).toBe(false)
  for (const label of ['CN2GIA', 'CN2 GIA', '9929', 'CMIN2', 'CTGNET GIA'])
    expect(premiumRoute({ ...entry, label })).toBe(true)
  for (const label of ['CN2GT', '4837', 'CMI', '163'])
    expect(premiumRoute({ ...entry, label })).toBe(false)
  for (const [label, short] of [['CN2 GT', 'CN2'], ['CMIN2', 'CMI2'], ['CTGNET GIA', 'CTGGIA'], ['10099/CUG', '10099']])
    expect(compactReturnRoute({ ...entry, label: label! })).toBe(short)
})
test('UTC evidence timestamps retain their instant independently of billing timezone', () => {
  expect(returnRouteTime('2026-07-25T11:00:00Z')).toBe('2026-07-25 11:00 UTC')
  expect(returnRouteTime('2026-07-25T19:00:00+08:00')).toBe('2026-07-25 11:00 UTC')
  expect(returnRouteTime('invalid')).toBe('时间未提供')
})
