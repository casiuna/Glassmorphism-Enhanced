import { expect, test } from '@playwright/test'
import { ipNetworkLabel, parsePublicProbeSummary, publicIpTypeLabel } from '../../src/utils/routeProbePublic'

const UUID = '00000000-0000-4000-8000-000000000001'
const at = '2026-11-26T00:00:00.000Z'

test('public summary keeps route names and IP score/type only', () => {
  const parsed = parsePublicProbeSummary({ schema: 1, nodes: { [UUID]: {
    routes: { telecom: { label: 'CN2GIA', collectedAt: at }, unicom: { label: '9929', collectedAt: at } },
    ip: { score: 76, origin: 'native', isResidential: false, isDatacenter: true, isVpn: false, isProxy: false, isTor: false, asn: 25820, isp: 'IT7 Networks Inc', fetchedAt: at },
  } } })
  expect(parsed.nodes[UUID]!.routes).toEqual({ telecom: { label: 'CN2GIA', collectedAt: at }, unicom: { label: '9929', collectedAt: at } })
  expect(parsed.nodes[UUID]!.ip!.score).toBe(76)
  expect(publicIpTypeLabel(parsed.nodes[UUID]!.ip)).toBe('原生')
})

test('malformed rows are dropped instead of guessed', () => {
  const parsed = parsePublicProbeSummary({ nodes: {
    'not-a-uuid': { routes: { telecom: { label: 'CN2GIA', collectedAt: at } } },
    [UUID]: {
      routes: { telecom: { label: '<script>', collectedAt: at }, mobile: { label: 'CMIN2', collectedAt: 'yesterday' }, unicom: { label: '4837' } },
      ip: { score: 140, origin: 'broadcast', fetchedAt: at },
    },
  } })
  expect(Object.keys(parsed.nodes)).toEqual([UUID])
  expect(parsed.nodes[UUID]!.routes).toEqual({})
  expect(parsed.nodes[UUID]!.ip!.score).toBeNull()
  expect(publicIpTypeLabel(parsed.nodes[UUID]!.ip)).toBeNull()
  expect(parsePublicProbeSummary(null)).toEqual({ nodes: {} })
  expect(parsePublicProbeSummary({ nodes: [] })).toEqual({ nodes: {} })
})

test('registered ≠ used is 广播; network type only when unambiguous', () => {
  const ip = { score: 60, origin: 'registered-elsewhere' as const, isResidential: null, isDatacenter: null, isVpn: null, isProxy: null, isTor: null, asn: null, isp: null, fetchedAt: at }
  expect(publicIpTypeLabel(ip)).toBe('广播')
  expect(publicIpTypeLabel(null)).toBeNull()
  expect(ipNetworkLabel({ ...ip, isResidential: true, isDatacenter: false })).toBe('住宅')
  expect(ipNetworkLabel({ ...ip, isResidential: false, isDatacenter: true })).toBe('机房')
  expect(ipNetworkLabel({ ...ip, isResidential: true, isDatacenter: true })).toBeNull()
  expect(ipNetworkLabel(ip)).toBeNull()
})

test('missing or conflicting origin evidence is shown as 无法判断', () => {
  const parsed = parsePublicProbeSummary({ nodes: { [UUID]: { ip: { score: 76, origin: 'unknown', fetchedAt: at } } } })
  expect(publicIpTypeLabel(parsed.nodes[UUID]!.ip)).toBe('无法判断')
})
