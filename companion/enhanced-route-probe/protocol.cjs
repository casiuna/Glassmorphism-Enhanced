'use strict'
// Selective redesign of Transit RouteProbeCoordinator (MIT):
// Copyright (c) 2026 yyy622hhh; Copyright (c) 2025 Tony Liu.
// Full notice: LICENSE. No Transit tag transport, legacy GET tokens or remote exec.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const JOB_ID = /^[0-9a-f]{48}$/
const HELPER_VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Z.+-]{1,80})?$/i
const CITIES = ['beijing', 'shanghai', 'guangzhou', 'hubei']
const CARRIERS = ['telecom', 'unicom', 'mobile']
const TQ = 'tq-tcp'
const TQ_PERIOD = 20160
const TQ_HELPER = /^0\.(?:3\.[23]|4\.\d{1,3})(?:[-+].*)?$/
// Helpers from 0.4.1 understand the per-job ipProfile flag; older ones reject unknown job keys.
const IP_FLAG_HELPER = /^0\.4\.(?:[1-9]|\d{2,3})(?:[-+].*)?$/
const TQ_TARGETS = {
  telecom: ['106.37.68.13', '180.102.111.180', '14.22.119.34', '42.202.219.238', '118.112.1.150'],
  unicom: ['221.222.185.232', '112.80.130.226', '122.13.24.8', '42.59.0.146', '119.6.217.100'],
  mobile: ['211.136.25.153', '36.155.201.54', '211.139.145.129', '111.26.55.227', '36.133.60.1'],
}
// Schema 5 (Helper 0.4.x): ten fixed TCP/80 targets per carrier from the public TcpQuality
// catalogue (getNodes?format=tsv&scope=v4, 2026-11-26): 北京 上海 江苏 浙江 广东 山东 湖北 四川 陕西 辽宁.
const TQ_TARGETS_V5 = {
  telecom: ['106.37.68.13', '101.226.101.195', '117.62.242.159', '183.131.147.4', '14.22.119.34', '140.249.80.180', '171.43.197.25', '118.112.1.150', '113.141.78.120', '42.101.49.95'],
  unicom: ['221.222.185.232', '58.246.163.108', '112.86.231.143', '60.12.119.66', '122.13.24.8', '61.179.132.179', '220.202.13.165', '119.6.217.100', '124.89.67.172', '42.59.0.145'],
  mobile: ['211.136.25.153', '117.185.117.117', '36.155.201.93', '112.13.92.194', '211.139.145.129', '120.221.173.240', '111.48.110.50', '36.133.60.2', '218.200.36.30', '36.143.199.207'],
}
const TQ_ASNS = { 4134: '163', 4809: 'CN2', 23764: 'CTGNET', 4837: '4837', 9929: '9929', 10099: '10099', 9808: 'CMNET', 58453: 'CMI', 58807: 'CMIN2' }
// "Best observed wins": any single path with clear evidence decides; best first per carrier.
const TQ_RANK = {
  telecom: ['CN2GIA', 'CN2GT', 'CTGNET', '163'],
  unicom: ['9929', '10099', '4837'],
  mobile: ['CMIN2', 'CMI'],
}
const TQ_LABELS = new Set([...Object.values(TQ_ASNS), ...Object.values(TQ_RANK).flat()])
const IP_ERRORS = ['disabled', 'no-public-ipv4', 'timeout', 'http-error', 'invalid-response', 'transport-failed']
const COUNTRY = /^[a-z]{2}$/
const RAW_HASH = /^[a-f0-9]{64}$/
const CDN_ID = 'hubei-cdn'
const CDN_HOSTS = { telecom: 'hb-ct-v4.ip.zstaticcdn.com', unicom: 'hb-cu-v4.ip.zstaticcdn.com', mobile: 'hb-cm-v4.ip.zstaticcdn.com' }
function cdnProfiles(raw) {
  const profiles = typeof raw === 'string' ? JSON.parse(raw) : (raw ?? {})
  keys(profiles, [CDN_ID])
  for (const profile of Object.values(profiles)) {
    keys(profile, CARRIERS)
    for (const carrier of CARRIERS) {
      const row = profile[carrier]
      keys(row, ['hostname', 'udpPort', 'tcpPort'])
      assert(row.hostname === CDN_HOSTS[carrier] && [row.udpPort, row.tcpPort].every(p => Number.isInteger(p) && [80, 443].includes(p)), 'unapproved CDN host/port')
    }
  }
  return profiles
}
function cdnBinding(profile) {
  return JSON.stringify(CARRIERS.map(c => [c, profile[c].hostname, profile[c].udpPort, profile[c].tcpPort]))
}
function bindingProfile(binding) {
  assert(typeof binding === 'string' && binding.length <= 512, 'bounded CDN binding required')
  const rows = JSON.parse(binding)
  assert(Array.isArray(rows) && rows.length === 3 && rows.every((r, i) => Array.isArray(r) && r.length === 4 && r[0] === CARRIERS[i]), 'invalid CDN binding')
  const profile = Object.fromEntries(rows.map(r => [r[0], { hostname: r[1], udpPort: r[2], tcpPort: r[3] }]))
  cdnProfiles({ [CDN_ID]: profile })
  assert(cdnBinding(profile) === binding, 'noncanonical CDN binding')
  return profile
}
function publicV4(ip) {
  if (!ipv4(ip))
    return false
  const [a, b, c] = ip.split('.').map(Number)
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113))
}
const STATUSES = ['ok', 'unknown', 'timeout', 'permission-denied', 'no-traceroute', 'probe-failed', 'output-limit']
const TARGETS = {
  beijing: ['219.141.140.10', '202.106.195.68', '221.179.155.161'],
  shanghai: ['202.96.209.133', '210.22.97.1', '211.136.112.200'],
  guangzhou: ['58.60.188.222', '210.21.196.6', '120.196.165.24'],
  hubei: ['202.103.24.68', '218.104.111.122', '211.137.58.20'],
}
function assert(value, message = 'invalid protocol input') {
  if (!value)
    throw new TypeError(message)
}
function keys(value, allowed) {
  assert(value && typeof value === 'object' && !Array.isArray(value))
  assert(Object.keys(value).every(key => allowed.includes(key)), 'unexpected fields')
}
function policy(raw) {
  keys(raw, ['enabled', 'nodes', 'cdnTargets'])
  const cdnTargets = cdnProfiles(raw.cdnTargets)
  const input = typeof raw.nodes === 'string' ? JSON.parse(raw.nodes) : raw.nodes || {}
  keys(input, Object.keys(input))
  assert(Object.keys(input).length <= 200, 'too many nodes')
  const nodes = { ...input }
  for (const uuid of Object.keys(nodes)) {
    assert(UUID.test(uuid), 'UUID required')
    const item = nodes[uuid]
    keys(item, ['enabled', 'city', 'periodMinutes', 'ipProfile'])
    assert(item.ipProfile === undefined || (typeof item.ipProfile === 'boolean' && item.city === TQ), 'IP profile lookup is only available with tq-tcp')
    assert(typeof item.enabled === 'boolean' && (item.city === TQ || CITIES.includes(item.city) || Object.hasOwn(cdnTargets, item.city)), 'invalid node policy')
    const minutes = item.city === TQ ? item.periodMinutes ?? TQ_PERIOD : item.periodMinutes
    assert(Number.isInteger(minutes) && minutes >= 60 && minutes <= (item.city === TQ ? TQ_PERIOD : 10080), 'invalid collection period')
    if (item.city === TQ)
      nodes[uuid] = { ...item, periodMinutes: minutes }
  }
  return { enabled: raw.enabled === true, nodes, ...(raw.cdnTargets !== undefined ? { cdnTargets } : {}) }
}
function normalizeResult(result, uuid, city, now) {
  if (result?.schema === 4 || city === TQ)
    return normalizeTq(result, uuid, city, now)
  if (result && [2, 3].includes(result.schema))
    return normalizeV2Result(result, uuid, city, now)
  keys(result, ['schema', 'uuid', 'city', 'collectedAt', 'source', 'carriers'])
  assert(result.schema === 1 && result.uuid === uuid && result.city === city, 'result binding mismatch')
  assert(['helper', 'fixture'].includes(result.source), 'invalid source')
  const time = Date.parse(result.collectedAt)
  assert(typeof result.collectedAt === 'string' && Number.isFinite(time) && Math.abs(now - time) <= 300000, 'invalid collectedAt')
  keys(result.carriers, CARRIERS)
  const carriers = {}
  for (const carrier of CARRIERS) {
    const row = result.carriers[carrier]
    keys(row, ['direction', 'target', 'status', 'reachedTarget', 'hops'])
    assert(row.direction === 'node-to-cn' && row.target === `${city}-${carrier}`, 'fixed target required')
    assert(STATUSES.includes(row.status) && typeof row.reachedTarget === 'boolean', 'invalid probe status')
    assert(Array.isArray(row.hops) && row.hops.length <= 20, 'hop limit')
    const ttls = new Set()
    const hops = row.hops.map((hop) => {
      keys(hop, ['ttl', 'asns'])
      assert(Number.isInteger(hop.ttl) && hop.ttl >= 1 && hop.ttl <= 20 && !ttls.has(hop.ttl), 'invalid hop TTL')
      ttls.add(hop.ttl)
      assert(Array.isArray(hop.asns) && hop.asns.length <= 4 && hop.asns.every(asn => Number.isInteger(asn) && asn > 0 && asn <= 4294967295), 'invalid ASN')
      return { ttl: hop.ttl, asns: [...new Set(hop.asns)] }
    })
    carriers[carrier] = { direction: 'node-to-cn', target: row.target, status: row.status, reachedTarget: row.reachedTarget, hops }
  }
  return { schema: 1, uuid, city, collectedAt: new Date(time).toISOString(), source: result.source, carriers }
}
const V4_PART = /^(?:0|[1-9]\d{0,2})$/
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/
const PREFIX_HINTS = { CN2: '59.43.', 163: '202.97.', CMI: '223.120.' }
function ipv4(ip) {
  return typeof ip === 'string' && ip.split('.').length === 4 && ip.split('.').every(p => V4_PART.test(p) && Number(p) <= 255)
}
function evidenceTime(value, now) {
  assert(typeof value === 'string' && UTC_TIME.test(value), 'UTC evidence time required')
  const time = Date.parse(value)
  assert(Number.isFinite(time) && Math.abs(now - time) <= 300000 && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19), 'invalid evidence time')
  return new Date(time).toISOString()
}
function normalizeIpProfile(profile, now) {
  keys(profile, ['source', 'fetchedAt', 'error', 'trustScore', 'countryCode', 'registeredCountryCode', 'geoCountryCodes', 'isPublicService', 'isResidential', 'isDatacenter', 'isVpn', 'isProxy', 'isTor', 'asn', 'isp'])
  assert(profile.source === 'net.coffee', 'invalid IP profile source')
  const fetchedAt = evidenceTime(profile.fetchedAt, now)
  if (profile.error !== undefined) {
    assert(IP_ERRORS.includes(profile.error) && Object.keys(profile).length === 3, 'invalid IP profile error')
    return { source: profile.source, fetchedAt, error: profile.error }
  }
  const flag = value => value === null || typeof value === 'boolean'
  assert(profile.trustScore === null || (Number.isInteger(profile.trustScore) && profile.trustScore >= 0 && profile.trustScore <= 100), 'invalid trust score')
  assert([profile.countryCode, profile.registeredCountryCode].every(code => code === null || (typeof code === 'string' && COUNTRY.test(code))), 'invalid country code')
  assert(profile.geoCountryCodes === undefined || (Array.isArray(profile.geoCountryCodes) && profile.geoCountryCodes.length >= 1 && profile.geoCountryCodes.length <= 8 && new Set(profile.geoCountryCodes).size === profile.geoCountryCodes.length && profile.geoCountryCodes.every(code => typeof code === 'string' && COUNTRY.test(code))), 'invalid geo source countries')
  assert(['isPublicService', 'isResidential', 'isDatacenter', 'isVpn', 'isProxy', 'isTor'].every(name => flag(profile[name])), 'invalid IP flags')
  assert(profile.asn === null || (Number.isInteger(profile.asn) && profile.asn > 0 && profile.asn <= 4294967295), 'invalid ASN')
  assert(profile.isp === null || (typeof profile.isp === 'string' && profile.isp.length <= 80 && ![...profile.isp].some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)), 'invalid ISP')
  return { ...profile, fetchedAt }
}
/** Display summary of the last valid IP profile (no IP address). */
function ipSummary(profile) {
  return profile ? { score: profile.trustScore, origin: ipOrigin(profile), isResidential: profile.isResidential, isDatacenter: profile.isDatacenter, isVpn: profile.isVpn, isProxy: profile.isProxy, isTor: profile.isTor, asn: profile.asn, isp: profile.isp, fetchedAt: profile.fetchedAt } : null
}
/** Outcome of the most recent lookup, for administrator diagnosis. */
function ipStatus(node) {
  if (!node?.tqAttempt)
    return null
  if (node.tqAttempt.schema !== 5)
    return 'helper-upgrade-required'
  if (!node.tqAttempt.ipProfile)
    return 'not-configured'
  return node.tqAttempt.ipProfile.error ?? 'ok'
}
/** 原生 only when geo and registered country agree; never for public anycast services. */
/**
 * Evidence-based origin. Net.Coffee omits is_public_service for ordinary IPs, so only an explicit
 * true counts as a public (anycast) service. 'native' needs every geolocation source to agree with
 * the registered country; 'registered-elsewhere' needs the sources to agree on a different one.
 * Missing or conflicting data is 'unknown' (shown as 无法判断). Never infers 广播.
 */
function ipOrigin(profile) {
  if (!profile || profile.error)
    return null
  if (profile.isPublicService === true || !profile.countryCode || !profile.registeredCountryCode)
    return 'unknown'
  const geo = new Set([profile.countryCode, ...(profile.geoCountryCodes ?? [])])
  if (geo.size !== 1)
    return 'unknown'
  return profile.countryCode === profile.registeredCountryCode ? 'native' : 'registered-elsewhere'
}
function normalizeTq(result, uuid, city, now) {
  const v5 = result?.schema === 5
  keys(result, ['schema', 'uuid', 'city', 'collectedAt', 'source', 'lookups', 'cacheHits', 'lookupFailed', 'carriers', ...(v5 ? ['ipProfile'] : [])])
  assert((result.schema === 4 || v5) && result.uuid === uuid && city === TQ && result.city === city && result.source === 'helper', 'invalid TQ result binding')
  const collectedAt = evidenceTime(result.collectedAt, now)
  keys(result.carriers, CARRIERS)
  const catalogue = v5 ? TQ_TARGETS_V5 : TQ_TARGETS
  const targetCount = result.carriers.telecom?.length
  assert(v5 ? targetCount === catalogue.telecom.length : targetCount === 3 || targetCount === 5, 'invalid fixed TQ target count')
  assert([result.lookups, result.cacheHits].every(Number.isInteger) && result.lookups >= 0 && result.lookups <= (v5 ? 320 : 96) && result.cacheHits >= 0 && result.cacheHits <= targetCount * CARRIERS.length * 20 && typeof result.lookupFailed === 'boolean', 'invalid ASN budget')
  for (const carrier of CARRIERS) {
    const paths = result.carriers[carrier]
    assert(Array.isArray(paths) && paths.length === targetCount, 'inconsistent fixed TQ target count')
    paths.forEach((row, index) => {
      keys(row, ['ip', 'status', 'reached', 'hops'])
      assert(row.ip === catalogue[carrier][index] && STATUSES.includes(row.status) && typeof row.reached === 'boolean' && Array.isArray(row.hops) && row.hops.length <= 20, 'invalid fixed TCP target')
      let last = 0
      for (const hop of row.hops) {
        assert(Array.isArray(hop) && hop.length === 3 && Number.isInteger(hop[0]) && hop[0] > last && hop[0] <= 20 && ipv4(hop[1]), 'invalid TCP hop')
        assert(Array.isArray(hop[2]) && hop[2].length <= 4 && new Set(hop[2]).size === hop[2].length && hop[2].every(n => Number.isInteger(n) && n > 0 && n <= 4294967295) && (!hop[2].length || (hop[1] !== row.ip && publicV4(hop[1]))), 'invalid public ASN evidence')
        last = hop[0]
      }
      assert(!row.reached || row.hops.some(h => h[1] === row.ip), 'no target response')
    })
  }
  return { ...result, collectedAt, ...(v5 && result.ipProfile !== undefined ? { ipProfile: normalizeIpProfile(result.ipProfile, now) } : {}) }
}
const TQ_MOBILE = ['CMIN2', 'CMI', 'CMNET']

function compactTqLabel(sequence) {
  const observed = TQ_MOBILE.find(label => sequence.includes(label))
  // Use CMI as the ordinary mobile display label, including domestic CMNET.
  // Keep the original AS9808/AS58453 observations distinct in raw evidence.
  const mobile = observed === 'CMNET' ? 'CMI' : observed
  let emitted = false
  return sequence.flatMap((label) => {
    if (!TQ_MOBILE.includes(label))
      return [label]
    if (emitted)
      return []
    emitted = true
    return [mobile]
  }).join(' → ')
}

// Backbone prefixes used only when a hop carries no ASN: 59.43/16 CN2, 202.97/16 ChinaNet 163
// backbone, 219.158/16 CU 4837 backbone, 218.105/16 + 210.51/16 CUII 9929, 223.120/16 CMI.
const TQ_PREFIX = [['59.43.', 'CN2'], ['202.97.', '163BB'], ['219.158.', '4837'], ['218.105.', '9929'], ['210.51.', '9929'], ['223.120.', 'CMI']]

function tqSequence(row) {
  // Partial paths count: a TCP trace that stops before the target still shows the backbone it took.
  if (!['ok', 'timeout'].includes(row.status))
    return []
  const sequence = []
  for (const [, ip, asns] of row.hops) {
    if (ip === row.ip)
      continue
    const labels = asns.filter(n => Object.hasOwn(TQ_ASNS, n)).map(n => TQ_ASNS[n])
    if (!asns.length)
      labels.push(...TQ_PREFIX.filter(([prefix]) => ip.startsWith(prefix)).map(([, label]) => label))
    for (const label of labels) {
      if (sequence.at(-1) !== label)
        sequence.push(label)
    }
  }
  return sequence
}

function classifyTqPath(carrier, row) {
  const seq = tqSequence(row)
  const has = label => seq.includes(label)
  if (carrier === 'telecom') {
    // CN2 with the 202.97 ChinaNet backbone in the same path is GT; CN2 without it is GIA.
    if (has('CN2'))
      return has('163BB') ? 'CN2GT' : 'CN2GIA'
    if (has('CTGNET'))
      return 'CTGNET'
    return has('163') || has('163BB') ? '163' : null
  }
  if (carrier === 'unicom') {
    if (has('9929'))
      return '9929'
    const cug = seq.indexOf('10099')
    // Agreed exception: 10099 handing over to 4837 is a 4837 route, not 10099.
    if (cug !== -1)
      return seq.slice(cug + 1).includes('4837') ? '4837' : '10099'
    return has('4837') ? '4837' : null
  }
  if (has('CMIN2'))
    return 'CMIN2'
  return has('CMI') || has('CMNET') ? 'CMI' : null
}

function tallyTq(result) {
  return Object.fromEntries(CARRIERS.map((carrier) => {
    const targets = result.carriers[carrier].map(row => ({ ip: row.ip, reached: row.reached, label: classifyTqPath(carrier, row) }))
    const label = TQ_RANK[carrier].find(best => targets.some(row => row.label === best)) ?? null
    return [carrier, { label, targets }]
  }))
}
function normalizeV2Result(result, uuid, city, now) {
  const cdn = result.schema === 3
  keys(result, ['schema', 'uuid', 'city', 'collectedAt', 'source', 'carriers', 'protocols', ...(cdn ? ['targetBinding', 'dns', 'captures', 'captureOrigin'] : [])])
  assert(result.uuid === uuid && result.city === city && (cdn ? city === CDN_ID : CITIES.includes(city)), 'result binding mismatch')
  assert((cdn ? ['helper', 'replay'] : ['helper', 'fixture']).includes(result.source), 'invalid source')
  assert(Array.isArray(result.protocols) && result.protocols.length >= 1 && result.protocols.length <= 2 && new Set(result.protocols).size === result.protocols.length && result.protocols.every(p => p === 'udp' || p === 'tcp'), 'fixed protocols required')
  const collectedAt = evidenceTime(result.collectedAt, now)
  let profile
  if (cdn) {
    assert(result.protocols.length === 2, 'CDN dual protocols required')
    profile = bindingProfile(result.targetBinding)
    keys(result.dns, CARRIERS)
    keys(result.captures, CARRIERS)
    keys(result.captureOrigin, ['uuid', 'city', 'collectedAt'])
    assert(UUID.test(result.captureOrigin.uuid) && ['hubei-cdn-trial', CDN_ID].includes(result.captureOrigin.city) && result.captureOrigin.collectedAt === result.collectedAt, 'invalid capture provenance')
    if (result.source === 'helper')
      assert(result.captureOrigin.uuid === uuid && result.captureOrigin.city === city, 'live origin mismatch')
    for (const c of CARRIERS) {
      const dns = result.dns[c]
      keys(dns, ['hostname', 'addresses', 'selectedIPv4', 'resolvedAt'])
      assert(dns.hostname === profile[c].hostname && Array.isArray(dns.addresses) && dns.addresses.length >= 1 && dns.addresses.length <= 16 && new Set(dns.addresses).size === dns.addresses.length && dns.addresses.every(publicV4) && dns.addresses.includes(dns.selectedIPv4), 'unsafe DNS snapshot')
      evidenceTime(dns.resolvedAt, Date.parse(collectedAt))
      assert(Date.parse(dns.resolvedAt) <= Date.parse(collectedAt), 'DNS after collection')
      keys(result.captures[c], result.protocols)
      for (const p of result.protocols) {
        const meta = result.captures[c][p]
        keys(meta, ['port', 'exitCode', 'executionStatus', 'rawSha256'])
        assert(meta.port === profile[c][`${p}Port`] && RAW_HASH.test(meta.rawSha256) && STATUSES.includes(meta.executionStatus) && meta.executionStatus !== 'unknown' && (meta.exitCode === null ? meta.executionStatus !== 'ok' : Number.isInteger(meta.exitCode) && meta.exitCode >= -255 && meta.exitCode <= 255) && (meta.executionStatus !== 'ok' || meta.exitCode === 0), 'invalid execution/port evidence')
      }
    }
  }
  keys(result.carriers, CARRIERS)
  const carriers = {}
  let queries = 0
  for (const carrier of CARRIERS) {
    keys(result.carriers[carrier], result.protocols)
    carriers[carrier] = {}
    for (const protocol of result.protocols) {
      const row = result.carriers[carrier][protocol]
      keys(row, ['protocol', 'family', 'direction', 'target', 'collectedAt', 'status', 'reachedTarget', 'hops', 'asnLookup'])
      assert(row.protocol === protocol && row.family === 4 && row.direction === 'node-to-cn' && row.target === `${city}-${carrier}`, 'fixed IPv4 target/protocol required')
      assert(STATUSES.includes(row.status) && typeof row.reachedTarget === 'boolean' && Array.isArray(row.hops) && row.hops.length <= 20, 'invalid protocol result')
      const at = evidenceTime(row.collectedAt, Date.parse(collectedAt))
      assert(Date.parse(at) <= Date.parse(collectedAt), 'protocol time after batch')
      const diagnostics = ['queryFailures', 'notQueried', 'budgetExhausted']
      keys(row.asnLookup, ['enabled', 'queries', 'cacheHits', 'failures', ...diagnostics])
      assert(typeof row.asnLookup.enabled === 'boolean' && ['queries', 'cacheHits', 'failures'].every(k => Number.isInteger(row.asnLookup[k]) && row.asnLookup[k] >= 0 && row.asnLookup[k] <= 80), 'invalid lookup accounting')
      assert(row.asnLookup.enabled || ['queries', 'cacheHits', 'failures'].every(k => row.asnLookup[k] === 0), 'disabled external lookup has activity')
      if (diagnostics.some(k => row.asnLookup[k] !== undefined)) {
        assert(diagnostics.every(k => Number.isInteger(row.asnLookup[k]) && row.asnLookup[k] >= 0 && row.asnLookup[k] <= 80 && (row.asnLookup.enabled || row.asnLookup[k] === 0)), 'invalid lookup diagnostics')
        assert(row.asnLookup.queryFailures + row.asnLookup.notQueried === row.asnLookup.failures && row.asnLookup.budgetExhausted <= row.asnLookup.notQueried, 'inconsistent lookup diagnostics')
      }
      queries += row.asnLookup.queries
      const ttls = new Set()
      const hops = row.hops.map((hop) => {
        keys(hop, ['ttl', 'asns', 'ips', 'asnSource', 'prefixHints'])
        assert(Number.isInteger(hop.ttl) && hop.ttl >= 1 && hop.ttl <= 20 && !ttls.has(hop.ttl), 'invalid hop TTL')
        ttls.add(hop.ttl)
        assert(Array.isArray(hop.ips) && hop.ips.length <= 4 && hop.ips.every(ipv4) && new Set(hop.ips).size === hop.ips.length, 'invalid IPv4 responses')
        assert(Array.isArray(hop.asns) && hop.asns.length <= 4 && hop.asns.every(n => Number.isInteger(n) && n > 0 && n <= 4294967295) && new Set(hop.asns).size === hop.asns.length, 'invalid ASN')
        assert(['none', 'traceroute', 'team-cymru'].includes(hop.asnSource) && (hop.asns.length ? hop.asnSource !== 'none' && hop.ips.length > 0 : hop.asnSource === 'none'), 'invalid ASN provenance')
        assert(hop.asnSource !== 'team-cymru' || row.asnLookup.enabled, 'Cymru provenance without consented lookup')
        if (hop.prefixHints !== undefined)
          assert(!hop.asns.length && Array.isArray(hop.prefixHints) && hop.prefixHints.length <= 3 && new Set(hop.prefixHints).size === hop.prefixHints.length && hop.prefixHints.every(h => Object.hasOwn(PREFIX_HINTS, h) && hop.ips.some(ip => ip.startsWith(PREFIX_HINTS[h]))), 'prefix hints are not real ASNs')
        return { ttl: hop.ttl, asns: [...hop.asns], ips: [...hop.ips], asnSource: hop.asnSource, ...(hop.prefixHints ? { prefixHints: [...hop.prefixHints] } : {}) }
      }).sort((a, b) => a.ttl - b.ttl)
      const target = cdn ? result.dns[carrier].selectedIPv4 : TARGETS[city][CARRIERS.indexOf(carrier)]
      if (cdn)
        assert(Date.parse(result.dns[carrier].resolvedAt) <= Date.parse(at), 'DNS after protocol')
      assert(!row.reachedTarget || hops.some(h => h.ips.includes(target)), 'target reachability lacks response evidence')
      assert(row.status !== 'ok' || (row.reachedTarget && hops.some(h => h.asns.length)), 'ok result lacks ASN/target evidence')
      carriers[carrier][protocol] = { protocol, family: 4, direction: 'node-to-cn', target: row.target, collectedAt: at, status: row.status, reachedTarget: row.reachedTarget, hops, asnLookup: { ...row.asnLookup } }
    }
  }
  assert(queries <= 8, 'external ASN query budget exceeded')
  return { schema: cdn ? 3 : 2, uuid, city, collectedAt, source: result.source, protocols: [...result.protocols], carriers, ...(cdn ? { targetBinding: result.targetBinding, dns: JSON.parse(JSON.stringify(result.dns)), captures: JSON.parse(JSON.stringify(result.captures)), captureOrigin: { ...result.captureOrigin } } : {}) }
}
class Coordinator {
  constructor(randomId, now = Date.now) {
    this.randomId = randomId
    this.now = now
    this.nodes = {}
  }

  node(uuid) {
    assert(typeof uuid === 'string' && UUID.test(uuid), 'UUID required')
    if (!this.nodes[uuid]) {
      assert(Object.keys(this.nodes).length < 200, 'node capacity reached')
      this.nodes[uuid] = { seenAt: null, job: null, latest: null, lastStarted: 0 }
    }
    return this.nodes[uuid]
  }

  enqueue(uuid, city, config) {
    const setting = config.nodes[uuid]
    assert(config.enabled && setting && setting.enabled && city === setting.city, 'node is not enabled for this city')
    const node = this.node(uuid)
    const now = this.now()
    if (node.job && node.job.expires > now && ['queued', 'running'].includes(node.job.status))
      return node.job
    assert(now - node.lastStarted >= 60000, 'node cooldown; retry after 60 seconds')
    assert(Object.values(this.nodes).filter(n => n.job && n.job.status === 'running' && n.job.leaseUntil > now).length < 4, 'global concurrency limit')
    node.job = { id: this.randomId(), city, status: 'queued', createdAt: now, expires: now + 600000, lease: null, leaseUntil: 0, ...(city === CDN_ID ? { targetBinding: cdnBinding(config.cdnTargets[city]) } : {}) }
    node.lastStarted = now
    return node.job
  }

  register(uuid, version) {
    assert(typeof version === 'string' && HELPER_VERSION.test(version), 'invalid helper version')
    const node = this.node(uuid)
    node.registeredAt = node.registeredAt ?? this.now()
    node.helperVersion = version
    return { schema: 1, uuid, registered: true }
  }

  poll(uuid, config, version) {
    if (version !== undefined)
      this.register(uuid, version)
    this.node(uuid).seenAt = this.now()
    const setting = config.nodes[uuid]
    if (!config.enabled || !setting || !setting.enabled) {
      const old = this.nodes[uuid]
      if (old && old.job && ['queued', 'running'].includes(old.job.status)) {
        old.job.status = 'cancelled'
        old.job.lease = null
      }
      return { schema: 1, uuid, state: 'disabled', job: null }
    }
    const node = this.node(uuid)
    node.seenAt = this.now()
    if (setting.city === TQ && !TQ_HELPER.test(node.helperVersion ?? ''))
      return { schema: 1, uuid, state: 'helper-upgrade-required', job: null }
    let job = node.job
    const now = this.now()
    if (job && (job.city !== setting.city || (job.city === CDN_ID && job.targetBinding !== cdnBinding(config.cdnTargets[CDN_ID])))) {
      job.status = 'cancelled'
      job.lease = null
    }
    if (job && ((job.expires <= now && ['queued', 'running'].includes(job.status)) || (job.city === TQ && job.status === 'running' && job.leaseUntil <= now)))
      job.status = 'expired'
    if ((!job || !['queued', 'running'].includes(job.status)) && now - node.lastStarted >= setting.periodMinutes * 60000)
      job = this.enqueue(uuid, setting.city, config)
    if (!job || !['queued', 'running'].includes(job.status) || (job.status === 'running' && job.leaseUntil > now))
      return { schema: 1, uuid, state: job ? job.status : 'idle', job: null }
    assert(Object.values(this.nodes).filter(n => n.job && n.job.status === 'running' && n.job.leaseUntil > now).length < 4, 'global concurrency limit')
    job.status = 'running'
    job.lease = this.randomId()
    job.leaseUntil = now + 180000
    const ipFlag = job.city === TQ && IP_FLAG_HELPER.test(node.helperVersion ?? '') ? { ipProfile: setting.ipProfile === true } : {}
    return { schema: 1, uuid, state: 'running', job: { id: job.id, city: job.city, lease: job.lease, leaseUntil: job.leaseUntil, ...(job.targetBinding ? { targetBinding: job.targetBinding } : {}), ...ipFlag } }
  }

  submit(uuid, body, config) {
    keys(body, ['token', 'uuid', 'job_id', 'lease', 'result'])
    assert(body.uuid === uuid, 'UUID authentication mismatch')
    const node = this.node(uuid)
    const job = node.job
    assert(config.enabled && config.nodes[uuid] && config.nodes[uuid].enabled, 'node disabled')
    assert(job && job.city === config.nodes[uuid].city, 'policy changed')
    assert(job && job.id === body.job_id && job.lease === body.lease, 'lease mismatch')
    assert(body.result?.source !== 'replay', 'historical replay requires disabled administrator restore')
    if (job.city === CDN_ID)
      assert(body.result?.schema === 3 && body.result.targetBinding === job.targetBinding && job.targetBinding === cdnBinding(config.cdnTargets[CDN_ID]), 'CDN policy/lease binding changed')
    const result = normalizeResult(body.result, uuid, job.city, this.now())
    if (job.status === 'completed') {
      assert(JSON.stringify(job.city === TQ ? node.tqAttempt : node.latest) === JSON.stringify(result), 'completed result differs')
      return { accepted: true, duplicate: true }
    }
    assert(job.status === 'running' && job.leaseUntil > this.now() && job.expires > this.now(), 'lease expired')
    if (job.city === TQ) {
      this.saveTq(node, result)
    }
    else {
      node.latest = result
    }
    job.status = 'completed'
    return { accepted: true, duplicate: false }
  }

  snapshot(config) {
    const nodes = {}
    for (const uuid of new Set([...Object.keys(config.nodes), ...Object.keys(this.nodes)])) {
      const node = this.nodes[uuid]
      const tq = config.nodes[uuid]?.city === TQ
      nodes[uuid] = {
        enabled: Boolean(config.enabled && config.nodes[uuid]?.enabled),
        seenAt: node ? node.seenAt : null,
        registeredAt: node?.registeredAt ?? null,
        helperVersion: node?.helperVersion || null,
        state: node && node.job ? (['queued', 'running'].includes(node.job.status) && node.job.expires <= this.now() ? 'expired' : node.job.status) : 'not-detected',
        latest: tq ? null : node?.latest ?? null,
        ...(tq && node?.tqAttempt ? { tq: this.tqSummary(node) } : {}),
        // Administrator-only: last valid IP profile plus the latest lookup outcome.
        ...(tq && node?.tqAttempt ? { ip: ipSummary(node.ipGood), ipStatus: ipStatus(node) } : {}),
      }
    }
    return { schema: 1, nodes }
  }

  exportState() { return { schema: 1, nodes: this.nodes } }

  saveTq(node, result) {
    node.tqAttempt = result
    // Failed lookups never replace the last valid profile.
    if (result.ipProfile && !result.ipProfile.error)
      node.ipGood = result.ipProfile
    node.tqGood ??= {}
    for (const [carrier, vote] of Object.entries(tallyTq(result))) {
      if (vote.label)
        node.tqGood[carrier] = { label: vote.label, collectedAt: result.collectedAt }
    }
  }

  importTq(uuid, capture, config) {
    const configured = Object.entries(config.nodes).filter(([, node]) => node.enabled)
    assert(config.enabled === false && configured.length === 1 && configured[0][0] === uuid && configured[0][1].city === TQ, 'disable scheduling and scope import to one configured TQ node')
    const now = this.now()
    const at = Date.parse(capture?.collectedAt)
    assert(now - TQ_PERIOD * 60000 < at && at <= now, 'saved capture must be within its original update cycle')
    const result = normalizeTq(capture, uuid, TQ, at)
    const node = this.node(uuid)
    assert(!node.tqAttempt || Date.parse(node.tqAttempt.collectedAt) < at, 'saved capture already present or superseded')
    assert(!node.job || !['queued', 'running'].includes(node.job.status), 'active lease must finish before importing')
    this.saveTq(node, result)
    // This was a genuine observation, not a synthetic lease or new probe.
    node.lastStarted = Math.max(node.lastStarted, at)
    return { imported: true, collectedAt: result.collectedAt }
  }

  tqSummary(node, labels = tallyTq(node.tqAttempt)) {
    return {
      collectedAt: node.tqAttempt.collectedAt,
      carriers: Object.fromEntries(CARRIERS.map((carrier) => {
        const vote = labels[carrier]
        const saved = node.tqGood?.[carrier]
        const lastValid = vote.label
          ? { label: vote.label, collectedAt: node.tqAttempt.collectedAt }
          : saved && { ...saved, label: compactTqLabel(saved.label.split(' → ')) }
        return [carrier, { lastValid: lastValid ?? null, majority: vote.label !== null, observed: [...new Set(vote.targets.map(row => row.label).filter(Boolean))] }]
      })),
    }
  }

  tqEvidence(uuid) {
    assert(UUID.test(uuid) && Object.hasOwn(this.nodes, uuid), 'invalid TQ UUID')
    const node = this.nodes[uuid]
    assert(node.tqAttempt, 'no TQ evidence for this node')
    const votes = tallyTq(node.tqAttempt)
    const lastValid = Object.fromEntries(Object.entries(this.tqSummary(node, votes).carriers).flatMap(([carrier, row]) => row.lastValid ? [[carrier, row.lastValid]] : []))
    return { protocol: 'tcp', periodMinutesDefault: TQ_PERIOD, attempt: node.tqAttempt, votes, lastValid }
  }

  /**
   * Public, unauthenticated summary: per node only the current route names and the IP
   * score/type. No IPs, hops, ASNs per hop, leases, versions or schedule.
   *
   * `visible` must be a Set of UUIDs that Komari currently shows to anonymous visitors,
   * obtained server-side. A node is returned only if it is in that set AND enabled in this
   * plugin. Anything else — private site (empty set), list unavailable or untrusted (null),
   * hidden or deleted nodes (absent) — returns nothing. Never rely on the theme to filter.
   */
  publicSummary(config, visible) {
    const nodes = {}
    if (!(visible instanceof Set))
      return { schema: 1, nodes }
    for (const [uuid, node] of Object.entries(this.nodes)) {
      if (!visible.has(uuid) || !config.enabled || !config.nodes[uuid]?.enabled)
        continue
      const row = {}
      if (node.tqAttempt) {
        const carriers = this.tqSummary(node).carriers
        const routes = Object.fromEntries(CARRIERS.flatMap(carrier => carriers[carrier].lastValid ? [[carrier, carriers[carrier].lastValid]] : []))
        if (Object.keys(routes).length)
          row.routes = routes
      }
      if (node.ipGood)
        row.ip = ipSummary(node.ipGood)
      if (row.routes || row.ip)
        nodes[uuid] = row
    }
    return { schema: 1, nodes }
  }

  restoreNode(uuid, node, config) {
    assert(config.enabled === false, 'disable collection before restoring')
    if (node.latest?.schema === 3)
      assert(config.cdnTargets?.[CDN_ID] && node.latest.targetBinding === cdnBinding(config.cdnTargets[CDN_ID]), 'administrator CDN whitelist required for import')
    this.importState({ schema: 1, nodes: { ...this.nodes, [uuid]: node } })
    return { restored: true, uuid }
  }

  importState(raw) {
    keys(raw, ['schema', 'nodes'])
    assert(raw.schema === 1 && Object.keys(raw.nodes).length <= 200, 'invalid stored state')
    for (const uuid of Object.keys(raw.nodes)) {
      assert(UUID.test(uuid), 'invalid stored UUID')
      const node = raw.nodes[uuid]
      keys(node, ['seenAt', 'registeredAt', 'helperVersion', 'lastStarted', 'latest', 'job', 'tqAttempt', 'tqGood', 'ipGood'])
      assert(Number.isFinite(node.lastStarted) && node.lastStarted >= 0, 'invalid stored node')
      assert(node.seenAt === null || (Number.isFinite(node.seenAt) && node.seenAt >= 0), 'invalid heartbeat')
      assert(node.registeredAt === undefined || (Number.isFinite(node.registeredAt) && node.registeredAt >= 0), 'invalid registration time')
      assert(node.helperVersion === undefined || (typeof node.helperVersion === 'string' && HELPER_VERSION.test(node.helperVersion)), 'invalid helper version')
      if (node.latest) {
        assert([1, 2, 3].includes(node.latest.schema), 'invalid legacy stored result')
        normalizeResult(node.latest, uuid, node.latest.city, Date.parse(node.latest.collectedAt))
      }
      if (node.tqAttempt)
        normalizeTq(node.tqAttempt, uuid, TQ, Date.parse(node.tqAttempt.collectedAt))
      if (node.ipGood) {
        const profile = normalizeIpProfile(node.ipGood, Date.parse(node.ipGood.fetchedAt))
        assert(!profile.error, 'stored IP profile must be a valid observation')
      }
      if (node.tqGood) {
        keys(node.tqGood, CARRIERS)
        for (const row of Object.values(node.tqGood)) {
          keys(row, ['label', 'collectedAt'])
          assert(typeof row.label === 'string' && row.label.length <= 180 && row.label.split(' → ').every(l => TQ_LABELS.has(l)), 'invalid saved route label')
          evidenceTime(row.collectedAt, Date.parse(row.collectedAt))
        }
      }
      if (node.job) {
        keys(node.job, ['id', 'city', 'status', 'createdAt', 'expires', 'lease', 'leaseUntil', 'targetBinding'])
        assert((CITIES.includes(node.job.city) || node.job.city === CDN_ID || node.job.city === TQ) && JOB_ID.test(node.job.id), 'invalid stored job')
        if (node.job.city === CDN_ID)
          bindingProfile(node.job.targetBinding)
        else
          assert(node.job.targetBinding === undefined, 'unexpected stored CDN binding')
        assert(['queued', 'running', 'completed', 'cancelled', 'expired'].includes(node.job.status), 'invalid job status')
        assert([node.job.createdAt, node.job.expires, node.job.leaseUntil].every(n => Number.isFinite(n) && n >= 0), 'invalid job clock')
        assert(node.job.lease === null || JOB_ID.test(node.job.lease), 'invalid lease')
      }
    }
    // Store.restore() checkpoints this migration atomically. Only derived
    // labels are updated; the captures, timestamps and schedule are untouched.
    this.nodes = Object.fromEntries(Object.entries(raw.nodes).map(([uuid, node]) => {
      if (!node.tqAttempt && !node.tqGood)
        return [uuid, node]
      const tqGood = node.tqAttempt
        ? Object.fromEntries(Object.entries(this.tqSummary(node).carriers).flatMap(([carrier, row]) => row.lastValid ? [[carrier, row.lastValid]] : []))
        : Object.fromEntries(Object.entries(node.tqGood).map(([carrier, row]) => [carrier, { ...row, label: compactTqLabel(row.label.split(' → ')) }]))
      return [uuid, { ...node, tqGood }]
    }))
  }
}
module.exports = { Coordinator, policy, normalizeResult, keys, UUID, CITIES, CARRIERS, TARGETS, CDN_ID, CDN_HOSTS, cdnProfiles, cdnBinding, bindingProfile, publicV4, TQ, TQ_PERIOD, TQ_TARGETS, TQ_TARGETS_V5, TQ_RANK, tallyTq, classifyTqPath, normalizeIpProfile, ipOrigin, ipSummary, ipStatus }
