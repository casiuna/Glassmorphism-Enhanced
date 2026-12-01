import type { ReturnCarrier } from '@/utils/returnRouteClassification'

/** Public plugin summary: route names and IP score/type only (no IPs or hop data). */
export interface PublicIpProfile {
  score: number | null
  /** unknown = data missing or conflicting (shown as 无法判断); null = no verdict available. */
  origin: 'native' | 'registered-elsewhere' | 'unknown' | null
  isResidential: boolean | null
  isDatacenter: boolean | null
  isVpn: boolean | null
  isProxy: boolean | null
  isTor: boolean | null
  asn: number | null
  isp: string | null
  fetchedAt: string
}
export interface PublicProbeNode {
  routes: Partial<Record<ReturnCarrier, { label: string, collectedAt: string }>>
  ip: PublicIpProfile | null
}
export interface PublicProbeSummary {
  nodes: Record<string, PublicProbeNode>
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LABEL = /^[\w →/]{1,60}$/
const CARRIERS: ReturnCarrier[] = ['telecom', 'unicom', 'mobile']
const MAX_NODES = 200

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}
function time(value: unknown): string | null {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null
}
function flag(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

export function parsePublicIpProfile(value: unknown): PublicIpProfile | null {
  const raw = record(value)
  const fetchedAt = time(raw?.fetchedAt)
  if (!raw || !fetchedAt)
    return null
  const score = typeof raw.score === 'number' && Number.isInteger(raw.score) && raw.score >= 0 && raw.score <= 100 ? raw.score : null
  const origin = raw.origin === 'native' || raw.origin === 'registered-elsewhere' || raw.origin === 'unknown' ? raw.origin : null
  const asn = typeof raw.asn === 'number' && Number.isInteger(raw.asn) && raw.asn > 0 ? raw.asn : null
  const isp = typeof raw.isp === 'string' && raw.isp.length <= 80 ? raw.isp : null
  return { score, origin, isResidential: flag(raw.isResidential), isDatacenter: flag(raw.isDatacenter), isVpn: flag(raw.isVpn), isProxy: flag(raw.isProxy), isTor: flag(raw.isTor), asn, isp, fetchedAt }
}

/** Defensive parse: unknown or malformed rows are dropped, never guessed. */
export function parsePublicProbeSummary(value: unknown): PublicProbeSummary {
  const nodes: Record<string, PublicProbeNode> = {}
  const rawNodes = record(record(value)?.nodes)
  if (!rawNodes)
    return { nodes }
  for (const [uuid, rawNode] of Object.entries(rawNodes).slice(0, MAX_NODES)) {
    const node = record(rawNode)
    if (!UUID.test(uuid) || !node)
      continue
    const routes: PublicProbeNode['routes'] = {}
    const rawRoutes = record(node.routes)
    for (const carrier of CARRIERS) {
      const row = record(rawRoutes?.[carrier])
      const collectedAt = time(row?.collectedAt)
      if (row && typeof row.label === 'string' && LABEL.test(row.label) && collectedAt)
        routes[carrier] = { label: row.label, collectedAt }
    }
    const ip = parsePublicIpProfile(node.ip)
    if (Object.keys(routes).length || ip)
      nodes[uuid] = { routes, ip }
  }
  return { nodes }
}

/**
 * 原生: every geolocation source agrees with the registered country. 广播: they agree on a
 * different country (registered ≠ used, the usual iplark-style definition). 无法判断: missing or
 * conflicting evidence.
 */
export function publicIpTypeLabel(ip: PublicIpProfile | null | undefined): string | null {
  if (ip?.origin === 'native')
    return '原生'
  if (ip?.origin === 'registered-elsewhere')
    return '广播'
  if (ip?.origin === 'unknown')
    return '无法判断'
  return null
}

/** Network type shown after the IP type: only when Net.Coffee is unambiguous. */
export function ipNetworkLabel(ip: PublicIpProfile | null | undefined): '住宅' | '机房' | null {
  if (ip?.isResidential === true && ip.isDatacenter !== true)
    return '住宅'
  if (ip?.isDatacenter === true && ip.isResidential !== true)
    return '机房'
  return null
}
