// IP quality / IP type come from ordinary Komari node tags, so no extra
// settings, plugin or backend is required. Supported tag forms (`;`-separated):
//   IP:97 · IP质量:97 · IPQ:97                    -> quality score 0-100
//   IP类型:原生 · IPType:原生 · 原生IP · 广播IP · 机房IP · 家宽IP -> IP type
// Only the node card header consumes these as pills; other views keep the raw tags.
const SCORE_TAG = /^(?:ip|ipq|ip质量|ip分数)\s*[:=：]\s*(\d{1,3})$/i
const TYPE_TAG = /^(?:ip类型|iptype|ip-type)\s*[:=：]\s*(\S.{0,11})$/i
const TYPE_WORD = /^(原生|广播|机房|家宽)\s*ip$/i

export type IpScoreLevel = 'good' | 'fair' | 'poor'

export interface NodeIpProfile {
  score: number | null
  scoreLevel: IpScoreLevel | null
  type: string | null
}

function parseScore(text: string): number | null {
  const match = SCORE_TAG.exec(text)
  if (!match)
    return null
  const value = Number(match[1])
  return value >= 0 && value <= 100 ? value : null
}

function parseType(text: string): string | null {
  return TYPE_TAG.exec(text)?.[1]?.trim() || TYPE_WORD.exec(text)?.[1] || null
}

export function isIpProfileTag(text: string): boolean {
  const value = text.trim()
  return parseScore(value) !== null || parseType(value) !== null
}

export function ipScoreLevel(score: number): IpScoreLevel {
  return score >= 80 ? 'good' : score >= 60 ? 'fair' : 'poor'
}

export function parseNodeIpProfile(texts: readonly string[]): NodeIpProfile {
  let score: number | null = null
  let type: string | null = null
  for (const raw of texts) {
    const text = raw.trim()
    score ??= parseScore(text)
    type ??= parseType(text)
  }
  return { score, scoreLevel: score === null ? null : ipScoreLevel(score), type }
}

type Rgb = [number, number, number]
function hexRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function mixHex(from: string, to: string, t: number): string {
  const a = hexRgb(from)
  const b = hexRgb(to)
  const k = Math.min(1, Math.max(0, t))
  return `#${a.map((v, i) => Math.round(v + (b[i]! - v) * k).toString(16).padStart(2, '0')).join('')}`
}

/**
 * Continuous health tone: 100 deep green → 70 light green; below 70 light yellow → 50 deep
 * yellow; below 50 light red → 0 deep red (lower is deeper).
 */
export function ipScoreTone(score: number): string {
  if (score >= 70)
    return mixHex('#86efac', '#15803d', (score - 70) / 30)
  if (score >= 50)
    return mixHex('#fde68a', '#ca8a04', (70 - score) / 20)
  return mixHex('#fca5a5', '#b91c1c', (50 - score) / 50)
}

/** IP type tones: 原生 / 机房 / 广播 as specified; others fall back to calm defaults. */
export const IP_TYPE_TONE: Record<string, string> = {
  原生: '#4ade80',
  机房: '#f87171',
  广播: '#fbbf24',
  家宽: '#2dd4bf',
  注册地不同: '#fbbf24',
  住宅: '#2dd4bf',
  无法判断: '#94a3b8',
}
export function ipTypeTone(type: string | null | undefined): string {
  return (type && IP_TYPE_TONE[type]) || '#a78bfa'
}

const SCORE_ONLY = (text: string) => parseScore(text.trim()) !== null
const TYPE_ONLY = (text: string) => parseType(text.trim()) !== null
const TAG_SUFFIX = /<[^<>]*>$/
function tagText(raw: string): string {
  // Strip a trailing `<color>` / `<厂商>` suffix the same way tag parsing does.
  return raw.trim().replace(TAG_SUFFIX, '').trim()
}

/**
 * Write an automatic IP profile into a Komari tag string. Only IP score / IP type tags are
 * replaced; every other tag keeps its text, color suffix and order. A missing value leaves the
 * existing tag of that kind untouched (e.g. a manual 广播IP when the origin is unknown).
 */
export function mergeIpProfileTags(tags: string | null | undefined, score: number | null, rawOrigin: 'native' | 'registered-elsewhere' | 'unknown' | null): string {
  // 无法判断 never overwrites an existing type tag (e.g. a manual 广播IP).
  const origin = rawOrigin === 'unknown' ? null : rawOrigin
  const list = (tags ?? '').split(';').map(tag => tag.trim()).filter(Boolean)
  const kept = list.filter((tag) => {
    const text = tagText(tag)
    return !(score !== null && SCORE_ONLY(text)) && !(origin !== null && TYPE_ONLY(text))
  })
  if (score !== null)
    kept.push(`IP:${Math.round(score)}`)
  if (origin === 'native')
    kept.push('原生IP')
  else if (origin === 'registered-elsewhere')
    kept.push('广播IP')
  return kept.join(';')
}
