// Selectively adapted from yyy622hhh/komari-theme-transit, MIT,
// ee9f31c5ff104e033ded858171ce0b63c672e878: routeClassification.ts ASN vocabulary.
// Copyright (c) 2026 yyy622hhh; Copyright (c) 2025 Tony Liu.
// Full permission notice: public/licenses/transit-MIT.txt.
// ASN observations are NOT evidence of GIA, SLA or another commercial product.
export const RETURN_CARRIERS = ['telecom', 'unicom', 'mobile'] as const
export type ReturnCarrier = typeof RETURN_CARRIERS[number]
export const RETURN_CARRIER_NAMES: Record<ReturnCarrier, string> = { telecom: '电信', unicom: '联通', mobile: '移动' }

// IDs, never an arbitrary hostname/command. This module only validates data;
// importing it or changing theme settings never schedules a network probe.
export const RETURN_TARGETS = {
  'beijing-telecom': { carrier: 'telecom', address: '219.141.140.10' },
  'beijing-unicom': { carrier: 'unicom', address: '202.106.195.68' },
  'beijing-mobile': { carrier: 'mobile', address: '221.179.155.161' },
  'shanghai-telecom': { carrier: 'telecom', address: '202.96.209.133' },
  'shanghai-unicom': { carrier: 'unicom', address: '210.22.97.1' },
  'shanghai-mobile': { carrier: 'mobile', address: '211.136.112.200' },
  'guangzhou-telecom': { carrier: 'telecom', address: '58.60.188.222' },
  'guangzhou-unicom': { carrier: 'unicom', address: '210.21.196.6' },
  'guangzhou-mobile': { carrier: 'mobile', address: '120.196.165.24' },
  'hubei-telecom': { carrier: 'telecom', address: '202.103.24.68' },
  'hubei-unicom': { carrier: 'unicom', address: '218.104.111.122' },
  'hubei-mobile': { carrier: 'mobile', address: '211.137.58.20' },
  'hubei-cdn-telecom': { carrier: 'telecom', address: '' },
  'hubei-cdn-unicom': { carrier: 'unicom', address: '' },
  'hubei-cdn-mobile': { carrier: 'mobile', address: '' },
} as const
export type ReturnTarget = keyof typeof RETURN_TARGETS
export interface ReturnHop { ttl: number, asns: number[], ips?: string[], asnSource?: 'none' | 'traceroute' | 'team-cymru', prefixHints?: Array<'CN2' | '163' | 'CMI'> }
export interface RouteClassification {
  label: string
  confidence: 'observed' | 'mixed' | 'uncertain'
  evidence: string
  // Same-TTL alternatives stay grouped: they must never become an ordered path.
  backbone: number[][]
  coverage: 'none' | 'partial' | 'supported'
  limitations: string[]
}
const BACKBONES: Record<number, { name: string, scope: string }> = {
  4134: { name: '163', scope: '国内骨干' },
  4809: { name: 'CN2', scope: '骨干网络，非 GIA 认证' },
  23764: { name: 'CTGNET', scope: '国际骨干' },
  4837: { name: '4837', scope: '国内骨干' },
  9929: { name: '9929', scope: '国内骨干' },
  10099: { name: '10099', scope: '国际骨干 / CUG' },
  9808: { name: 'CMNET', scope: '国内骨干' },
  58453: { name: 'CMI', scope: '国际骨干' },
  58807: { name: 'CMIN2', scope: '骨干网络，非产品认证' },
}

export function classifyReturnRoute(carrier: ReturnCarrier, hops: readonly ReturnHop[], reachedTarget: boolean): RouteClassification {
  const ordered = [...hops].sort((a, b) => a.ttl - b.ttl)
  const frames: Array<{ ttl: number, asns: number[] }> = []
  for (const hop of ordered) {
    const last = frames.at(-1)
    if (last?.ttl === hop.ttl)
      last.asns = [...new Set([...last.asns, ...hop.asns])].sort((a, b) => a - b)
    else
      frames.push({ ttl: hop.ttl, asns: [...new Set(hop.asns)].sort((a, b) => a - b) })
  }
  const backbone: number[][] = []
  for (const frame of frames) {
    const known = frame.asns.filter(asn => BACKBONES[asn])
    if (known.length && JSON.stringify(backbone.at(-1)) !== JSON.stringify(known))
      backbone.push(known)
  }
  const hidden = !frames.length || frames[0]!.ttl !== 1 || frames.some((h, i) => !h.asns.length || (i > 0 && h.ttl - frames[i - 1]!.ttl > 1))
  const ambiguous = frames.some(h => h.asns.length > 1)
  const matches = frames.filter(h => h.asns.some(asn => BACKBONES[asn]))
  const distinctResponses = new Set(ordered.filter(h => h.asns.some(asn => BACKBONES[asn])).flatMap(h => h.ips ?? []))
  const limitations = [
    ...(!reachedTarget ? ['未确认到达目标'] : []),
    ...(hidden ? ['路径不完整：隐藏跳或 ASN 缺失'] : []),
    ...(matches.length < 2 ? ['骨干仅部分观测，后续骨干未确认'] : []),
    ...(ambiguous ? ['同 TTL 多 ASN，无先后关系'] : []),
    ...(distinctResponses.size === 1 ? ['骨干仅单个响应 IPv4，不能确认端到端线路'] : []),
  ]
  const coverage = !backbone.length ? 'none' : limitations.length ? 'partial' : 'supported'
  const raw = ordered.map(h => `TTL${h.ttl} ${h.asns.length ? h.asns.map(n => `AS${n}`).join('/') : '*'}`).join(' → ') || '没有可识别的逐跳 ASN'
  const scopes = backbone.map(group => group.map(asn => `AS${asn} ${BACKBONES[asn]!.scope}`).join(' / ')).join(' → ')
  const evidence = `目标方向 ${RETURN_CARRIER_NAMES[carrier]}；${raw}${scopes ? `；已观测骨干顺序：${scopes}（非直连证明；未见部分不补造）` : ''}${limitations.length ? `；${limitations.join('；')}` : '；多跳观测，非端到端或产品认证'}`
  if (!backbone.length) {
    const hints = [...new Set(ordered.filter(h => !h.asns.length).flatMap(h => h.prefixHints ?? []))]
    return { label: hints.length ? `疑似 ${hints.join('/')}（仅 IP 前缀，非 ASN）` : '未知', confidence: 'uncertain', evidence, backbone, coverage, limitations }
  }
  const name = backbone.map(group => group.length === 1 ? BACKBONES[group[0]!]!.name : `[${group.map(asn => BACKBONES[asn]!.name).join(' / ')} 同 TTL]`).join(' → ')
  return {
    label: `${name}${backbone.length > 1 ? ' 混合' : ''}${coverage === 'partial' ? '（部分观测）' : ''}`,
    confidence: coverage === 'partial' ? 'uncertain' : backbone.length > 1 ? 'mixed' : 'observed',
    evidence,
    backbone,
    coverage,
    limitations,
  }
}
