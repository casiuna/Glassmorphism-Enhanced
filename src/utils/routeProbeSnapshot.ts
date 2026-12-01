import type { ReturnCarrier } from '@/utils/returnRouteClassification'
import type { AutoReturnRoute, ReturnRouteDisplay, ReturnRouteDocument } from '@/utils/returnRoutes'
import type { ProbeProtocol } from '@/utils/routeProbeEvidence'
import type { PublicIpProfile } from '@/utils/routeProbePublic'
import { CDN_ID, cdnTraceFromSnapshot } from '@/utils/cdnRouteEvidence'
import { classifyReturnRoute, RETURN_CARRIERS } from '@/utils/returnRouteClassification'
import { parseReturnRouteConfig, resolveReturnRoutes } from '@/utils/returnRoutes'
import { evidenceKeys } from '@/utils/routeProbeEvidence'
import { parsePublicIpProfile } from '@/utils/routeProbePublic'

export type ProtocolPaths = Partial<Record<ReturnCarrier, Partial<Record<ProbeProtocol, AutoReturnRoute>>>>
export interface ProbeNode {
  enabled: boolean
  state: string
  seenAt: number | null
  registeredAt?: number | null
  helperVersion?: string | null
  auto: Partial<Record<ReturnCarrier, AutoReturnRoute>>
  protocols?: ProtocolPaths
  tq?: TqSummary
  /** Administrator-only: last valid IP profile and the latest lookup outcome (plugin ≥0.4.3). */
  ip?: PublicIpProfile | null
  ipStatus?: string | null
}
interface TqSummary {
  collectedAt: string
  carriers: Record<ReturnCarrier, { lastValid: { label: string, collectedAt: string } | null, majority: boolean, observed: string[] }>
}
/** `invalid` lists node UUIDs whose evidence failed validation; they are skipped, never guessed. */
export interface ProbeSnapshot { nodes: Record<string, ProbeNode>, invalid?: string[] }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/
// Same label set as Route Plugin 0.4.x TQ_LABELS (incl. CN2GIA / CN2GT) plus legacy 0.3.x sequences.
const TQ_LABEL = /^(?:163|CN2|CN2GIA|CN2GT|CTGNET|4837|9929|10099|CMNET|CMI|CMIN2)(?: → (?:163|CN2|CN2GIA|CN2GT|CTGNET|4837|9929|10099|CMNET|CMI|CMIN2)){0,19}$/
// One distinct label per fixed target at most: 0.3.x has 5 targets, 0.4.x has 10.
const TQ_MAX_OBSERVED = 10
const IP_STATUS = /^[a-z0-9-]{1,40}$/

function tqTime(value: unknown): string {
  if (typeof value !== 'string' || !UTC_TIME.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 19) !== value.slice(0, 19))
    throw new Error('invalid TQ collection time')
  return value
}

function parseTq(value: unknown): TqSummary {
  evidenceKeys(value, ['collectedAt', 'carriers'])
  const collectedAt = tqTime(value.collectedAt)
  const raw = value.carriers
  evidenceKeys(raw, RETURN_CARRIERS)
  const carriers = {} as TqSummary['carriers']
  for (const carrier of RETURN_CARRIERS) {
    const row = raw[carrier]
    evidenceKeys(row, ['lastValid', 'majority', 'observed'])
    if (typeof row.majority !== 'boolean' || !Array.isArray(row.observed) || row.observed.length > TQ_MAX_OBSERVED || new Set(row.observed).size !== row.observed.length || !row.observed.every(v => typeof v === 'string' && TQ_LABEL.test(v)))
      throw new Error('invalid TQ votes')
    let lastValid: TqSummary['carriers'][ReturnCarrier]['lastValid'] = null
    if (row.lastValid !== null) {
      evidenceKeys(row.lastValid, ['label', 'collectedAt'])
      const at = tqTime(row.lastValid.collectedAt)
      if (typeof row.lastValid.label !== 'string' || !TQ_LABEL.test(row.lastValid.label) || Date.parse(at) > Date.parse(collectedAt) || (row.majority && (at !== collectedAt || !row.observed.includes(row.lastValid.label))))
        throw new Error('invalid TQ majority label')
      lastValid = { label: row.lastValid.label, collectedAt: at }
    }
    else if (row.majority) {
      throw new Error('missing TQ majority label')
    }
    carriers[carrier] = { lastValid, majority: row.majority, observed: row.observed }
  }
  return { collectedAt, carriers }
}

/**
 * Strict by default: any malformed node throws (fail closed). With `isolate`, a malformed node is
 * skipped and listed in `invalid` instead, so one bad node cannot hide the others or lock the
 * management panel; it is still never displayed as detected.
 */
export function parseProbeSnapshot(raw: unknown, { isolate = false }: { isolate?: boolean } = {}): ProbeSnapshot {
  if (!raw || typeof raw !== 'object')
    throw new Error('invalid companion snapshot')
  const data = raw as { schema?: unknown, nodes?: Record<string, Record<string, unknown>> }
  if (data.schema !== 1 || !data.nodes || typeof data.nodes !== 'object' || Array.isArray(data.nodes) || Object.keys(data.nodes).length > 400)
    throw new Error('invalid companion protocol')
  const nodes: ProbeSnapshot['nodes'] = {}
  const invalid: string[] = []
  for (const [uuid, value] of Object.entries(data.nodes)) {
    // One malformed node must not hide every other node (or lock the management panel).
    try {
      if (!UUID.test(uuid) || !value || typeof value.enabled !== 'boolean' || typeof value.state !== 'string')
        throw new Error('invalid companion node')
      const latest = value.latest as ({ schema: number, uuid: string, city?: string, source: string, collectedAt: string, carriers: Record<string, unknown>, protocols?: unknown } & Record<string, unknown>) | null
      let auto: ProbeNode['auto'] = {}
      let protocols: ProtocolPaths | undefined
      if (latest) {
        if (![1, 2, 3].includes(latest.schema) || latest.uuid !== uuid || !(latest.schema === 3 ? ['helper', 'replay'] : ['helper', 'fixture']).includes(latest.source) || !latest.carriers || !RETURN_CARRIERS.every(carrier => Object.hasOwn(latest.carriers, carrier)))
          throw new Error('invalid companion result binding')
        if (latest.schema === 1) {
          const rows = Object.fromEntries(Object.entries(latest.carriers).map(([carrier, row]) => [carrier, { ...(row as object), collectedAt: latest.collectedAt, source: latest.source }]))
          const parsed = parseReturnRouteConfig({ version: 1, nodes: { [uuid]: { auto: rows } } })
          if (parsed.error)
            throw new Error('invalid companion route evidence')
          auto = parsed.document.nodes[uuid]!.auto
        }
        else {
          const cdn = latest.schema === 3
          evidenceKeys(latest, ['schema', 'uuid', 'city', 'source', 'collectedAt', 'protocols', 'carriers', ...(cdn ? ['targetBinding', 'dns', 'captures', 'captureOrigin'] : [])])
          if (!(cdn ? latest.city === CDN_ID : ['beijing', 'shanghai', 'guangzhou', 'hubei'].includes(String(latest.city))) || !Array.isArray(latest.protocols) || !latest.protocols.length || latest.protocols.length > 2 || (cdn && latest.protocols.length !== 2) || new Set(latest.protocols).size !== latest.protocols.length || !latest.protocols.every(p => p === 'tcp' || p === 'udp'))
            throw new Error('invalid fixed protocol selection')
          const batchTime = Date.parse(latest.collectedAt)
          if (typeof latest.collectedAt !== 'string' || !UTC_TIME.test(latest.collectedAt) || !Number.isFinite(batchTime) || new Date(batchTime).toISOString().slice(0, 19) !== latest.collectedAt.slice(0, 19))
            throw new Error('invalid batch time')
          if (cdn) {
            evidenceKeys(latest.captureOrigin, ['uuid', 'city', 'collectedAt'])
            if (typeof latest.captureOrigin.uuid !== 'string' || !UUID.test(latest.captureOrigin.uuid) || !['hubei-cdn-trial', CDN_ID].includes(String(latest.captureOrigin.city)) || latest.captureOrigin.collectedAt !== latest.collectedAt || (latest.source === 'helper' && (latest.captureOrigin.uuid !== uuid || latest.captureOrigin.city !== latest.city)))
              throw new Error('invalid recorded capture provenance')
          }
          evidenceKeys(latest.carriers, RETURN_CARRIERS)
          protocols = {}
          let queries = 0
          for (const carrier of RETURN_CARRIERS) {
            const values = latest.carriers[carrier]
            evidenceKeys(values, latest.protocols)
            protocols[carrier] = {}
            for (const protocol of latest.protocols as ProbeProtocol[]) {
              const row = values[protocol]
              evidenceKeys(row, ['protocol', 'family', 'direction', 'target', 'collectedAt', 'status', 'reachedTarget', 'hops', 'asnLookup'])
              if (row.protocol !== protocol || row.target !== `${latest.city}-${carrier}` || typeof row.status !== 'string' || row.family !== 4)
                throw new Error('invalid fixed protocol binding')
              const parsed = parseReturnRouteConfig({ version: 1, nodes: { [uuid]: { auto: { [carrier]: { ...row, source: latest.source, ...(cdn ? { cdn: cdnTraceFromSnapshot(latest, carrier, protocol) } : {}) } } } } })
              if (parsed.error)
                throw new Error('invalid protocol evidence')
              const trace = parsed.document.nodes[uuid]!.auto[carrier]!
              const time = Date.parse(trace.collectedAt)
              if (time > batchTime || batchTime - time > 300000)
                throw new Error('protocol time outside batch')
              queries += trace.asnLookup!.queries
              protocols[carrier]![protocol] = trace
            }
            const traces = Object.values(protocols[carrier]!)
            const newest = [...traces].sort((a, b) => Date.parse(b.collectedAt) - Date.parse(a.collectedAt))[0]!
            // A multi-protocol placeholder has no combined hops. Presentation is
            // derived from each independent record below, never a flattened path.
            auto[carrier] = traces.length === 1 ? newest : { ...newest, hops: [], status: 'unknown', reachedTarget: false }
          }
          if (queries > 8)
            throw new Error('ASN query budget exceeded')
        }
      }
      nodes[uuid] = { enabled: value.enabled, state: value.state.slice(0, 40), seenAt: typeof value.seenAt === 'number' && Number.isFinite(value.seenAt) ? value.seenAt : null, registeredAt: typeof value.registeredAt === 'number' && Number.isFinite(value.registeredAt) ? value.registeredAt : null, helperVersion: typeof value.helperVersion === 'string' ? value.helperVersion.slice(0, 96) : null, auto, ...(protocols ? { protocols } : {}), ...(value.tq !== undefined && !latest ? { tq: parseTq(value.tq) } : {}), ...(value.ip !== undefined ? { ip: parsePublicIpProfile(value.ip) } : {}), ...(typeof value.ipStatus === 'string' && IP_STATUS.test(value.ipStatus) ? { ipStatus: value.ipStatus } : {}) }
    }
    catch (error) {
      if (!isolate)
        throw error
      invalid.push(UUID.test(uuid) ? uuid : 'invalid-uuid')
    }
  }
  return invalid.length ? { nodes, invalid } : { nodes }
}

// TQ has its own two-week cadence. A failed attempt must not update the
// timestamp on the previous valid label, including after the next due date.
export function tqRouteDisplay(node: ProbeNode | undefined, base: ReturnRouteDisplay, now: number): ReturnRouteDisplay {
  const tq = node?.tq
  if (!node?.enabled || !tq || base.source === 'manual' || Date.parse(tq.collectedAt) > now + 300000)
    return base
  const { lastValid, majority, observed } = tq.carriers[base.carrier]
  const partial = observed.length ? `；本轮观测到 ${observed.join(' / ')}` : ''
  const reason = majority ? 'TQ TCP：本轮观测到的最好线路' : lastValid ? 'TQ TCP：本轮无有效证据，保留上次有效结果' : 'TQ TCP：本轮无有效证据'
  return { carrier: base.carrier, tq: true, source: 'auto', label: lastValid?.label ?? '未知', status: lastValid ? 'fresh-auto' : 'unknown', at: lastValid?.collectedAt ?? tq.collectedAt, detail: `${reason}${partial}` }
}

export function withProbeResults(document: ReturnRouteDocument, uuid: string, snapshot: ProbeSnapshot): ReturnRouteDocument {
  const node = snapshot.nodes[uuid]
  if (!node?.enabled)
    return document
  const existing = document.nodes[uuid] ?? { manual: {}, auto: {} }
  const auto = { ...existing.auto }
  for (const carrier of RETURN_CARRIERS) {
    const incoming = node.auto[carrier]
    const saved = auto[carrier]
    if (incoming && (!saved || Date.parse(incoming.collectedAt) >= Date.parse(saved.collectedAt)))
      auto[carrier] = incoming
  }
  return { version: 1, nodes: { [uuid]: { manual: existing.manual, auto } } }
}

export function protocolEvidenceGroups(uuid: string, paths: ProtocolPaths, ttlHours: number, now: number) {
  return (['unicom', 'telecom', 'mobile'] as const).flatMap((carrier) => {
    const values = paths[carrier]
    if (!values || !Object.keys(values).length)
      return []
    const rows = (Object.entries(values) as Array<[ProbeProtocol, AutoReturnRoute]>).map(([protocol, trace]) => ({ protocol, trace, display: resolveReturnRoutes({ version: 1, nodes: { [uuid]: { manual: {}, auto: { [carrier]: trace } } } }, uuid, true, ttlHours, now).find(r => r.carrier === carrier)! }))
    const base = rows[0]!.display
    return [{ carrier, rows, summary: protocolRouteDisplay(uuid, base, values, ttlHours, now) }]
  })
}

export function pathSignature(trace: AutoReturnRoute): string {
  // Observed backbone sequence only, NOT a claim that router paths are equal.
  return JSON.stringify(classifyReturnRoute('telecom', trace.hops, trace.reachedTarget).backbone)
}
export function protocolRouteDisplay(uuid: string, base: ReturnRouteDisplay, paths: Partial<Record<ProbeProtocol, AutoReturnRoute>>, ttlHours: number, now: number): ReturnRouteDisplay {
  if (base.source === 'manual')
    return base
  const items = Object.entries(paths) as Array<[ProbeProtocol, AutoReturnRoute]>
  const displays = items.map(([protocol, trace]) => ({ protocol, trace, display: resolveReturnRoutes({ version: 1, nodes: { [uuid]: { manual: {}, auto: { [base.carrier]: trace } } } }, uuid, true, ttlHours, now).find(r => r.carrier === base.carrier)! }))
  if (!displays.length)
    return base
  const detail = displays.map(r => `${r.protocol.toUpperCase()}: ${r.display.label} (${r.display.status}) · ${r.trace.collectedAt} · ${r.display.detail}`).join('；')
  const known = displays.filter(r => r.display.hasBackboneEvidence && (r.display.status === 'fresh-auto' || r.display.status === 'unknown'))
  if (displays.length === 1) {
    const row = displays[0]!
    return { ...row.display, protocolState: 'single', label: row.display.hasBackboneEvidence ? `${row.display.label}（仅 ${row.protocol.toUpperCase()} 观测）` : row.display.label, detail: `${detail}；仅单协议观测，非商业线路认证` }
  }
  if (displays.every(r => r.display.status === 'expired'))
    return { ...base, hasBackboneEvidence: false, label: '已过期', status: 'expired', protocolState: 'partial', detail }
  if (known.length === 1) {
    const row = known[0]!
    return { ...row.display, label: `${row.display.label}（仅 ${row.protocol.toUpperCase()} 观测）`, protocolState: 'partial', detail: `${detail}；仅单协议有当前骨干证据，另一协议缺失、失败或过期，未合并` }
  }
  if (!known.length)
    return { ...base, hasBackboneEvidence: false, label: 'TCP/UDP 无有效骨干证据', status: 'unknown', protocolState: 'partial', detail }
  // Do not compare different target bindings or distant collection times as one
  // measurement. schema2/3 retains the independently validated raw records.
  const [a, b] = known
  const comparable = a!.trace.target === b!.trace.target && a!.trace.cdn?.selectedIPv4 === b!.trace.cdn?.selectedIPv4 && a!.trace.cdn?.port === b!.trace.cdn?.port && Math.abs(Date.parse(a!.trace.collectedAt) - Date.parse(b!.trace.collectedAt)) <= 300000
  if (!comparable || pathSignature(a!.trace) !== pathSignature(b!.trace))
    return { ...base, hasBackboneEvidence: true, label: `${known.map(r => `${r.protocol.toUpperCase()}: ${r.display.label}`).join(' / ')}（${comparable ? '协议分歧' : '不同目标或时间，不汇总'}）`, status: 'unknown', protocolState: 'different', detail: `${detail}；${comparable ? '已观测骨干不同' : '目标绑定或时间不同'}，原始路径独立保留，未拼接` }
  const cautious = known.find(r => r.display.status === 'unknown')?.display ?? known[0]!.display
  return { ...cautious, protocolState: 'same', detail: `${detail}；TCP/UDP 已观测骨干一致，不表示逐跳路径相同或端到端完全确认；不代表商业线路认证` }
}
