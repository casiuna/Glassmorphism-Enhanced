// Contract test: snapshots produced by the real Route Plugin protocol (0.4.x) must parse in the
// theme. Fixture data only — no Komari backend, network or probes.
import { createRequire } from 'node:module'
import { expect, test } from '@playwright/test'
import { parseProbeSnapshot } from '../../src/utils/routeProbeSnapshot'

const require = createRequire(import.meta.url)
const plugin = require('../../companion/enhanced-route-probe/protocol.cjs')

const NEW = '00000000-0000-4000-8000-000000000001'
const OLD = '00000000-0000-4000-8000-000000000002'

function pluginSnapshot() {
  const now = Date.now()
  const at = new Date(now).toISOString()
  let n = 0
  const c = new plugin.Coordinator(() => (n++).toString(16).padStart(48, '0'), () => now)
  // One 0.4.x round whose telecom paths show all four telecom labels.
  const telecom: Record<number, Array<[number, string, number[]]>> = {
    0: [[2, '59.43.1.1', []]],
    1: [[2, '202.97.1.1', []], [3, '59.43.1.2', []]],
    2: [[2, '8.8.4.4', [23764]]],
    3: [[2, '202.97.2.2', []]],
  }
  const v5 = {
    schema: 5,
    uuid: NEW,
    city: 'tq-tcp',
    source: 'helper',
    collectedAt: at,
    lookups: 0,
    cacheHits: 0,
    lookupFailed: false,
    carriers: Object.fromEntries(Object.entries(plugin.TQ_TARGETS_V5 as Record<string, string[]>).map(([k, ips]) => [k, ips.map((ip, i) => ({ ip, status: 'ok', reached: false, hops: k === 'telecom' ? (telecom[i] ?? []) : [] }))])),
  }
  c.node(NEW)
  c.saveTq(c.nodes[NEW], plugin.normalizeResult(v5, NEW, 'tq-tcp', now))
  // A node restored from a 0.3.x (schema 4) checkpoint with legacy saved labels.
  const v4 = {
    schema: 4,
    uuid: OLD,
    city: 'tq-tcp',
    source: 'helper',
    collectedAt: at,
    lookups: 1,
    cacheHits: 0,
    lookupFailed: false,
    carriers: Object.fromEntries(Object.entries(plugin.TQ_TARGETS as Record<string, string[]>).map(([k, ips]) => [k, ips.map(ip => ({ ip, status: 'ok', reached: true, hops: [[1, '8.8.4.4', [k === 'unicom' ? 10099 : k === 'telecom' ? 4134 : 9808]], [2, '9.9.9.9', [k === 'unicom' ? 4837 : 4134]], [3, ip, []]] }))])),
  }
  c.importState({ schema: 1, nodes: { ...c.exportState().nodes, [OLD]: { seenAt: now, lastStarted: now, latest: null, job: null, tqAttempt: v4, tqGood: { telecom: { label: 'CN2', collectedAt: at }, unicom: { label: '10099 → 163', collectedAt: at } } } } })
  return c.snapshot(plugin.policy({ enabled: true, nodes: { [NEW]: { enabled: true, city: 'tq-tcp' }, [OLD]: { enabled: true, city: 'tq-tcp' } } }))
}

test('theme accepts CN2GIA / CN2GT and four telecom labels in one round from plugin 0.4.x', () => {
  const parsed = parseProbeSnapshot(pluginSnapshot())
  const telecom = parsed.nodes[NEW]!.tq!.carriers.telecom
  expect(telecom.lastValid!.label).toBe('CN2GIA')
  expect(telecom.observed).toEqual(['CN2GIA', 'CN2GT', 'CTGNET', '163'])
  expect(parsed.invalid).toBeUndefined()
})

test('results restored from 0.3.x checkpoints stay compatible', () => {
  const parsed = parseProbeSnapshot(pluginSnapshot())
  const old = parsed.nodes[OLD]!.tq!.carriers
  expect(old.telecom.lastValid!.label).toBe('163')
  // Agreed rule: 10099 handing over to 4837 is reported as 4837.
  expect(old.unicom.lastValid!.label).toBe('4837')
  expect(old.mobile.lastValid!.label).toBe('CMI')
})

test('legacy labels and sequences still parse; unknown labels and duplicates do not', () => {
  const snap = pluginSnapshot()
  const row = snap.nodes[OLD].tq.carriers.telecom
  row.majority = false
  for (const label of ['CN2', 'CMNET', '10099 → 163', 'CN2 → 163']) {
    row.lastValid = { label, collectedAt: row.lastValid.collectedAt }
    expect(parseProbeSnapshot(structuredClone(snap)).nodes[OLD]!.tq!.carriers.telecom.lastValid!.label).toBe(label)
  }
  for (const observed of [['GIA'], ['163', '163'], Array.from({ length: 11 }, (_, i) => (i % 2 ? '163' : 'CN2'))]) {
    const bad = structuredClone(snap)
    bad.nodes[OLD].tq.carriers.telecom.observed = observed
    expect(() => parseProbeSnapshot(bad)).toThrow()
  }
})

test('isolate mode skips only the malformed node; strict mode still fails closed', () => {
  const snap = pluginSnapshot()
  snap.nodes[NEW].tq.carriers.telecom.observed = ['NOT-A-LABEL']
  expect(() => parseProbeSnapshot(structuredClone(snap))).toThrow()
  const parsed = parseProbeSnapshot(snap, { isolate: true })
  expect(Object.keys(parsed.nodes)).toEqual([OLD])
  expect(parsed.invalid).toEqual([NEW])
})

test('administrator snapshot IP profile and lookup status parse in the theme (plugin 0.4.3)', () => {
  const now = Date.now()
  const at = new Date(now).toISOString()
  let n = 0
  const c = new plugin.Coordinator(() => (n++).toString(16).padStart(48, '0'), () => now)
  const capture = (ipProfile?: unknown) => ({
    schema: 5,
    uuid: NEW,
    city: 'tq-tcp',
    source: 'helper',
    collectedAt: at,
    lookups: 0,
    cacheHits: 0,
    lookupFailed: false,
    carriers: Object.fromEntries(Object.entries(plugin.TQ_TARGETS_V5 as Record<string, string[]>).map(([k, ips]) => [k, ips.map(ip => ({ ip, status: 'ok', reached: false, hops: [] }))])),
    ...(ipProfile ? { ipProfile } : {}),
  })
  const config = plugin.policy({ enabled: true, nodes: { [NEW]: { enabled: true, city: 'tq-tcp' } } })
  c.node(NEW)
  c.saveTq(c.nodes[NEW], plugin.normalizeResult(capture({ source: 'net.coffee', fetchedAt: at, trustScore: 76, countryCode: 'us', registeredCountryCode: 'us', isPublicService: false, isResidential: false, isDatacenter: true, isVpn: false, isProxy: false, isTor: false, asn: 25820, isp: 'IT7 Networks Inc' }), NEW, 'tq-tcp', now))
  c.saveTq(c.nodes[NEW], plugin.normalizeResult(capture({ source: 'net.coffee', fetchedAt: at, error: 'http-error' }), NEW, 'tq-tcp', now))
  const node = parseProbeSnapshot(c.snapshot(config)).nodes[NEW]!
  expect(node.ip!.score).toBe(76)
  expect(node.ip!.origin).toBe('native')
  expect(node.ipStatus).toBe('http-error')
})
