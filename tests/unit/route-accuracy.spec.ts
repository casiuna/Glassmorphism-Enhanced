import type { ReturnCarrier, ReturnHop } from '../../src/utils/returnRouteClassification'
import type { AutoReturnRoute } from '../../src/utils/returnRoutes'
import { expect, test } from '@playwright/test'
import { classifyReturnRoute } from '../../src/utils/returnRouteClassification'
import { summaryReturnRoutes } from '../../src/utils/returnRouteDisplay'
import { resolveReturnRoutes } from '../../src/utils/returnRoutes'
import { parseAsnLookup } from '../../src/utils/routeProbeEvidence'
import { pathSignature, protocolRouteDisplay } from '../../src/utils/routeProbeSnapshot'

// All paths here are constructed cases, NOT reconstructed trial-node measurements.
const UUID = '00000000-0000-4000-8000-000000000001'
const AT = '2026-07-25T11:00:00.000Z'
const NOW = Date.parse('2026-07-25T12:00:00.000Z')
function hops(sequence: number[]): ReturnHop[] {
  return sequence.map((asn, i) => ({ ttl: i + 1, asns: asn ? [asn] : [], ips: asn ? [`8.8.4.${i + 1}`] : [], asnSource: asn ? 'traceroute' : 'none' }))
}
function trace(sequence: number[], overrides: Partial<AutoReturnRoute> = {}): AutoReturnRoute {
  return { direction: 'node-to-cn', target: 'beijing-telecom', collectedAt: AT, source: 'helper', status: 'ok', reachedTarget: true, hops: hops(sequence), ...overrides }
}
function display(row: AutoReturnRoute) {
  return resolveReturnRoutes({ version: 1, nodes: { [UUID]: { manual: {}, auto: { telecom: row } } } }, UUID, true, 24, NOW)[0]!
}
for (const [carrier, sequence, expected] of [
  ['unicom', [10099, 4837], '10099 → 4837 混合'],
  ['telecom', [10099, 10099], '10099'],
  ['mobile', [4837, 4837], '4837'],
  ['telecom', [4134, 4134], '163'],
  ['mobile', [9808, 9808], 'CMNET'],
  ['telecom', [4134, 4837], '163 → 4837 混合'],
  ['mobile', [10099, 4837, 10099], '10099 → 4837 → 10099 混合'],
] as Array<[ReturnCarrier, number[], string]>) {
  test(`constructed cross-carrier ordered evidence ${carrier}/${sequence}`, () => {
    const result = classifyReturnRoute(carrier, hops(sequence), true)
    expect(result.label).toBe(expected)
    expect(result.coverage).toBe('supported')
  })
}
test('one AS10099 is retained, with no fabricated AS4837 or end-to-end confirmation', () => {
  const result = classifyReturnRoute('telecom', hops([10099]), false)
  expect(result).toMatchObject({ label: '10099（部分观测）', coverage: 'partial', confidence: 'uncertain', backbone: [[10099]] })
  expect(result.evidence).toContain('未确认到达目标')
  expect(result.evidence).not.toContain('AS4837')
})
test('hidden, private/unknown and missing first TTL do not erase known backbone', () => {
  const input = [{ ttl: 3, asns: [] }, { ttl: 7, asns: [10099] }, { ttl: 10, asns: [4837] }]
  expect(classifyReturnRoute('telecom', input, false)).toMatchObject({ backbone: [[10099], [4837]], label: '10099 → 4837 混合（部分观测）', coverage: 'partial' })
})
test('same-TTL alternatives are never serialized as a fictitious ordered path', () => {
  const result = classifyReturnRoute('mobile', [{ ttl: 1, asns: [4837] }, { ttl: 1, asns: [10099] }], true)
  expect(result.backbone).toEqual([[4837, 10099]])
  expect(result.label).toContain('同 TTL')
  expect(result.label).not.toContain('→')
  expect(result.coverage).toBe('partial')
})
test('ASN4809 only proves observed CN2, never GIA/GT/product status', () => {
  for (const sequence of [[4809], [4809, 4809], [4134, 4809]]) {
    const result = classifyReturnRoute('telecom', hops(sequence), true)
    expect(result.label).not.toMatch(/GIA|GT/)
  }
})
test('unmapped AS58563 stays in evidence, not invented as a mapped backbone', () => {
  const result = classifyReturnRoute('telecom', hops([58563]), true)
  expect(result.label).toBe('未知')
  expect(result.evidence).toContain('AS58563')
  expect(result.backbone).toEqual([])
})
test('same backbone with different TTL/IP/hidden hops yields common name only', () => {
  const udp = trace([10099, 4837])
  const tcp = trace([0, 10099, 0, 4837], { protocol: 'tcp', status: 'unknown' })
  tcp.hops[1]!.ips = ['1.1.1.1']
  const original = structuredClone({ udp, tcp })
  expect(pathSignature(udp)).toBe(pathSignature(tcp))
  const result = protocolRouteDisplay(UUID, display(udp), { udp, tcp }, 24, NOW)
  expect(result).toMatchObject({ protocolState: 'same', hasBackboneEvidence: true })
  expect(result.label).toContain('10099 → 4837')
  expect(result.label).toContain('部分观测')
  expect(result.detail).toContain('不表示逐跳路径相同')
  expect({ udp, tcp }).toEqual(original)
  expect(summaryReturnRoutes([result], true)).toEqual([result])
})
test('different backbones retain each protocol name without concatenating hops', () => {
  const udp = trace([4134, 4134])
  const tcp = trace([58453, 58453])
  const result = protocolRouteDisplay(UUID, display(udp), { udp, tcp }, 24, NOW)
  expect(result.protocolState).toBe('different')
  expect(result.label).toContain('UDP: 163')
  expect(result.label).toContain('TCP: CMI')
  expect(result.label).toContain('协议分歧')
  expect(result.label).not.toContain('163 → CMI')
  expect(summaryReturnRoutes([result], true)).toEqual([result])
  expect(summaryReturnRoutes([result], false)).toEqual([])
})
for (const other of [trace([], { status: 'probe-failed', reachedTarget: false }), trace([], { status: 'unknown', reachedTarget: false }), trace([9808], { collectedAt: '2026-07-23T11:00:00.000Z' })]) {
  test(`known single protocol survives other ${other.status}/${other.collectedAt}`, () => {
    const udp = trace([10099])
    const result = protocolRouteDisplay(UUID, display(udp), { udp, tcp: other }, 24, NOW)
    expect(result.protocolState).toBe('partial')
    expect(result.label).toBe('10099（部分观测）（仅 UDP 观测）')
    expect(summaryReturnRoutes([result], true)).toEqual([result])
  })
}
test('expired, simulated, replay and zero-ASN evidence cannot become live summary', () => {
  for (const row of [trace([10099], { source: 'fixture' }), trace([10099], { source: 'replay' }), trace([10099], { collectedAt: '2026-07-23T11:00:00.000Z' }), trace([], { status: 'unknown' })])
    expect(summaryReturnRoutes([display(row)], true)).toEqual([])
})
test('different CDN destination or collection epoch never becomes common measured path', () => {
  const udp = trace([4134, 4134])
  const tcp = trace([4134, 4134], { collectedAt: '2026-07-25T10:30:00.000Z' })
  expect(protocolRouteDisplay(UUID, display(udp), { udp, tcp }, 24, NOW).protocolState).toBe('different')
})
test('manual overrides retain first priority even when automatic protocols disagree', () => {
  const manual = { ...display(trace([4134])), source: 'manual' as const, status: 'manual' as const, label: '手动标签' }
  expect(protocolRouteDisplay(UUID, manual, { udp: trace([4134]), tcp: trace([4837]) }, 24, NOW)).toEqual(manual)
})
test('legacy lookup counts remain readable, with no fabricated diagnostic breakdown', () => {
  expect(parseAsnLookup({ enabled: true, queries: 1, cacheHits: 0, failures: 3 })).not.toHaveProperty('queryFailures')
})
test('new optional counters are strict, bounded and arithmetically consistent', () => {
  const counters = { enabled: true, queries: 1, cacheHits: 0, failures: 3, queryFailures: 1, notQueried: 2, budgetExhausted: 1 }
  expect(parseAsnLookup(counters)).toEqual(counters)
  for (const override of [{ notQueried: 81 }, { budgetExhausted: 3 }, { queryFailures: 2 }, { notQueried: '2' }, { enabled: false }, { evil: 0 }, { queryFailures: undefined }])
    expect(() => parseAsnLookup({ ...counters, ...override })).toThrow()
})
