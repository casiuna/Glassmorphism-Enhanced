const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { Coordinator, policy, normalizeResult, TQ_TARGETS, TQ_TARGETS_V5, tallyTq, classifyTqPath, normalizeIpProfile, ipOrigin } = require('../../companion/enhanced-route-probe/protocol.cjs')
const { ClientRequestLimiter } = require('../../companion/enhanced-route-probe/request-limits.cjs')
const { Store } = require('../../companion/enhanced-route-probe/storage.cjs')

const UUID = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const NOW = Date.parse('2026-11-07T00:00:00Z')
function setup() {
  let now = NOW
  const c = new Coordinator(() => randomBytes(24).toString('hex'), () => now)
  const config = policy({ enabled: true, nodes: { [UUID]: { enabled: true, city: 'beijing', periodMinutes: 360 } } })
  return {
    c,
    config,
    advance(ms) {
      now += ms
    },
  }
}
function result(uuid = UUID, now = NOW) {
  return {
    schema: 1,
    uuid,
    city: 'beijing',
    source: 'fixture',
    collectedAt: new Date(now).toISOString(),
    carriers: Object.fromEntries(['telecom', 'unicom', 'mobile'].map(carrier => [carrier, { direction: 'node-to-cn', target: `beijing-${carrier}`, status: 'ok', reachedTarget: true, hops: [{ ttl: 1, asns: [4134] }] }])),
  }
}
function submit(c, config, job, value = result()) {
  return c.submit(UUID, { uuid: UUID, job_id: job.id, lease: job.lease, result: value }, config)
}

test('TQ TCP defaults to 14 days, votes per carrier and retains last valid on failure', () => {
  let now = NOW
  const c = new Coordinator(() => randomBytes(24).toString('hex'), () => now)
  const config = policy({ enabled: true, nodes: { [UUID]: { enabled: true, city: 'tq-tcp' } } })
  assert.equal(config.nodes[UUID].periodMinutes, 20160)
  assert.equal(c.poll(UUID, config, '0.3.1').job, null)
  const capture = (vote, count = 3) => ({
    schema: 4,
    uuid: UUID,
    city: 'tq-tcp',
    source: 'helper',
    collectedAt: new Date(now).toISOString(),
    lookups: 1,
    cacheHits: 0,
    lookupFailed: !vote,
    carriers: Object.fromEntries(Object.entries(TQ_TARGETS).map(([carrier, ips]) => [carrier, ips.slice(0, count).map((ip, i) => ({ ip, status: 'ok', reached: true, hops: [[2, '8.8.4.4', i >= Math.floor(count / 2) + 1 || !vote ? [] : [carrier === 'unicom' ? 4837 : 4134]], [3, ip, []]] }))])),
  })
  const job = c.poll(UUID, config, '0.3.2').job
  assert.throws(() => submit(c, config, job, { ...capture(true), lookups: 97 }), /budget/)
  assert.equal(submit(c, config, job, capture(true)).accepted, true)
  assert.equal(submit(c, config, job, capture(true)).duplicate, true)
  assert.equal(c.tqEvidence(UUID).votes.unicom.label, '4837')
  assert.equal(c.tqEvidence(UUID).votes.telecom.label, '163')
  const lastValid = structuredClone(c.tqEvidence(UUID).lastValid)
  now += 60000
  assert.equal(c.poll(UUID, config, '0.3.2').job, null)
  c.enqueue(UUID, 'tq-tcp', config)
  assert.equal(submit(c, config, c.poll(UUID, config, '0.3.2').job, capture(false)).accepted, true)
  assert.equal(c.tqEvidence(UUID).votes.unicom.label, null)
  assert.deepEqual(c.tqEvidence(UUID).lastValid, lastValid)
  assert.equal(c.snapshot(config).nodes[UUID].latest, null)
  const restored = new Coordinator(() => randomBytes(24).toString('hex'), () => now)
  restored.importState(JSON.parse(JSON.stringify(c.exportState())))
  assert.deepEqual(restored.tqEvidence(UUID).lastValid, lastValid)
  now += (20160 * 60000) - 1
  assert.equal(restored.poll(UUID, config, '0.3.2').job, null)
  now += 1
  const expanded = restored.poll(UUID, config, '0.3.3').job
  assert(expanded)
  const five = capture(true, 5)
  const mixed = structuredClone(five)
  mixed.carriers.mobile.pop()
  assert.throws(() => submit(restored, config, expanded, mixed), /target count/)
  const unknown = structuredClone(five)
  unknown.carriers.mobile[3].ip = unknown.carriers.mobile[4].ip
  assert.throws(() => submit(restored, config, expanded, unknown), /fixed TCP target/)
  assert.equal(submit(restored, config, expanded, { ...five, cacheHits: 250 }).accepted, true)
  assert.equal(restored.tqEvidence(UUID).votes.telecom.label, '163')
  assert.equal(restored.tqEvidence(UUID).votes.telecom.targets.length, 5)
})

test('TQ shows the best observed mobile route, keeps CMNET as CMI and retains last valid', () => {
  const { c } = setup()
  const config = policy({ enabled: true, nodes: { [UUID]: { enabled: true, city: 'tq-tcp' } } })
  const capture = (time, sequences) => ({
    schema: 4,
    uuid: UUID,
    city: 'tq-tcp',
    source: 'helper',
    collectedAt: new Date(time).toISOString(),
    lookups: 9,
    cacheHits: 0,
    lookupFailed: false,
    carriers: Object.fromEntries(Object.entries(TQ_TARGETS).map(([carrier, ips]) => [carrier, ips.slice(0, 3).map((ip, i) => {
      const hops = sequences[carrier]?.[i] ?? []
      return { ip, status: 'ok', reached: true, hops: [...hops.map((asn, j) => [j + 1, `8.8.4.${j + 4}`, [asn]]), [hops.length + 1, ip, []]] }
    })])),
  })
  const old = capture(NOW, { telecom: [[4134], [4134], []], unicom: [[4837], [4837], []], mobile: [[9808], [58453, 9808], [58807, 58453]] })
  c.importState({ schema: 1, nodes: { [UUID]: { latest: null, seenAt: NOW, job: null, lastStarted: NOW, tqAttempt: old, tqGood: {} } } })
  const oldLabels = c.tqEvidence(UUID).lastValid
  assert.deepEqual(Object.fromEntries(Object.entries(oldLabels).map(([k, v]) => [k, v.label])), { telecom: '163', unicom: '4837', mobile: 'CMIN2' })
  assert.deepEqual(c.tqEvidence(UUID).votes.mobile.targets.map(r => r.label), ['CMI', 'CMI', 'CMIN2'])
  const current = c.exportState().nodes[UUID]
  assert.deepEqual(current.tqAttempt, old)
  assert.deepEqual(current.tqGood, oldLabels)
  c.saveTq(current, capture(NOW + 60000, {}))
  assert.deepEqual(c.tqEvidence(UUID).lastValid, oldLabels)
  assert.equal(c.snapshot(config).nodes[UUID].tq.carriers.mobile.majority, false)
})

test('TQ classifies per carrier: CN2 GIA vs GT, 9929 over 10099, 10099→4837 counts as 4837', () => {
  const row = (hops, extra = {}) => ({ ip: '1.0.0.1', status: 'ok', reached: true, hops: [...hops, [hops.length + 1, '1.0.0.1', []]], ...extra })
  // Telecom: CN2 without the 202.97 ChinaNet backbone is GIA; with it, GT.
  assert.equal(classifyTqPath('telecom', row([[1, '8.8.4.4', [4809]], [2, '8.8.4.5', [4134]]])), 'CN2GIA')
  assert.equal(classifyTqPath('telecom', row([[1, '59.43.1.1', []]])), 'CN2GIA')
  assert.equal(classifyTqPath('telecom', row([[1, '202.97.1.1', []], [2, '59.43.1.1', []]])), 'CN2GT')
  assert.equal(classifyTqPath('telecom', row([[1, '202.97.1.1', []]])), '163')
  assert.equal(classifyTqPath('telecom', row([[1, '8.8.4.4', [23764]]])), 'CTGNET')
  // A hop with an ASN never falls back to a prefix guess.
  assert.equal(classifyTqPath('telecom', row([[1, '59.43.1.1', [4134]]])), '163')
  // Unicom.
  assert.equal(classifyTqPath('unicom', row([[1, '8.8.4.4', [10099]], [2, '8.8.4.5', [9929]]])), '9929')
  assert.equal(classifyTqPath('unicom', row([[1, '8.8.4.4', [10099]], [2, '8.8.4.5', [4837]]])), '4837')
  assert.equal(classifyTqPath('unicom', row([[1, '8.8.4.4', [10099]]])), '10099')
  assert.equal(classifyTqPath('unicom', row([[1, '219.158.1.1', []]])), '4837')
  assert.equal(classifyTqPath('unicom', row([[1, '218.105.1.1', []]])), '9929')
  // Mobile.
  assert.equal(classifyTqPath('mobile', row([[1, '8.8.4.4', [58453]], [2, '8.8.4.5', [58807]]])), 'CMIN2')
  assert.equal(classifyTqPath('mobile', row([[1, '223.120.1.1', []]])), 'CMI')
  assert.equal(classifyTqPath('mobile', row([[1, '8.8.4.4', [9808]]])), 'CMI')
  // Partial paths count; failed executions do not; other carriers' backbones are not borrowed.
  assert.equal(classifyTqPath('telecom', row([[1, '59.43.1.1', []]], { status: 'timeout', reached: false })), 'CN2GIA')
  assert.equal(classifyTqPath('telecom', row([[1, '59.43.1.1', []]], { status: 'probe-failed', reached: false })), null)
  assert.equal(classifyTqPath('telecom', row([[1, '8.8.4.4', [4837]]])), null)
})

test('TQ best observed route wins from a single path; no majority needed', () => {
  const paths = [4134, 4134, 4134, 4134, 4809].map((asn, i) => ({ ip: `8.8.4.${i + 4}`, status: 'ok', reached: true, hops: [[1, '1.1.1.1', [asn]]] }))
  const unicom = [[4837], [10099, 4837], [10099]].map((asns, i) => ({ ip: `9.9.9.${i + 1}`, status: 'ok', reached: true, hops: asns.map((asn, j) => [j + 1, `1.1.1.${j + 1}`, [asn]]) }))
  const before = structuredClone(paths)
  const result = tallyTq({ carriers: { telecom: paths, unicom, mobile: [] } })
  assert.equal(result.telecom.label, 'CN2GIA')
  assert.deepEqual(result.unicom.targets.map(row => row.label), ['4837', '4837', '10099'])
  assert.equal(result.unicom.label, '10099')
  assert.equal(result.mobile.label, null)
  assert.deepEqual(paths, before)
})

function v5Capture(time, { hops = {}, ipProfile } = {}) {
  return {
    schema: 5,
    uuid: UUID,
    city: 'tq-tcp',
    source: 'helper',
    collectedAt: new Date(time).toISOString(),
    lookups: 120,
    cacheHits: 3,
    lookupFailed: false,
    carriers: Object.fromEntries(Object.entries(TQ_TARGETS_V5).map(([carrier, ips]) => [carrier, ips.map((ip, i) => ({
      ip,
      status: i % 3 === 0 ? 'timeout' : 'ok',
      reached: i % 3 !== 0,
      hops: [...(hops[carrier]?.[i] ?? []), ...(i % 3 !== 0 ? [[19, ip, []]] : [])],
    }))])),
    ...(ipProfile ? { ipProfile } : {}),
  }
}
const PROFILE = { source: 'net.coffee', trustScore: 76, countryCode: 'us', registeredCountryCode: 'us', isPublicService: false, isResidential: false, isDatacenter: true, isVpn: false, isProxy: false, isTor: false, asn: 25820, isp: 'IT7 Networks Inc' }

test('schema 5: ten fixed targets, IP profile stored, failures keep the last valid profile', () => {
  const { c } = setup()
  const config = policy({ enabled: true, nodes: { [UUID]: { enabled: true, city: 'tq-tcp' } } })
  c.register(UUID, '0.4.0')
  const job = c.poll(UUID, config, '0.4.0').job
  assert.equal(job.city, 'tq-tcp')
  const first = v5Capture(NOW, { hops: { telecom: { 4: [[3, '59.43.8.1', []]] }, unicom: { 1: [[4, '8.8.4.4', [9929]]] } }, ipProfile: { ...PROFILE, fetchedAt: new Date(NOW).toISOString() } })
  assert.equal(c.submit(UUID, { uuid: UUID, job_id: job.id, lease: job.lease, result: first }, config).accepted, true)
  const visible = new Set([UUID])
  const pub = c.publicSummary(config, visible).nodes[UUID]
  assert.deepEqual(Object.fromEntries(Object.entries(pub.routes).map(([k, v]) => [k, v.label])), { telecom: 'CN2GIA', unicom: '9929' })
  assert.equal(pub.ip.score, 76)
  assert.equal(pub.ip.origin, 'native')
  const text = JSON.stringify(c.publicSummary(config, visible))
  for (const secret of [...TQ_TARGETS_V5.telecom, '59.43.8.1', '8.8.4.4', 'lease', 'helperVersion', 'hops'])
    assert(!text.includes(secret), `public summary leaked ${secret}`)
  // A later failed lookup is accepted but never replaces the stored profile.
  const failed = v5Capture(NOW, { ipProfile: { source: 'net.coffee', fetchedAt: new Date(NOW).toISOString(), error: 'http-error' } })
  c.saveTq(c.exportState().nodes[UUID], normalizeResult(failed, UUID, 'tq-tcp', NOW))
  assert.equal(c.publicSummary(config, visible).nodes[UUID].ip.score, 76)
  // Wrong catalogue / count is rejected.
  const wrong = v5Capture(NOW)
  wrong.carriers.telecom[0].ip = TQ_TARGETS.telecom[1]
  assert.throws(() => normalizeResult(wrong, UUID, 'tq-tcp', NOW))
  const short = v5Capture(NOW)
  short.carriers.telecom.pop()
  assert.throws(() => normalizeResult(short, UUID, 'tq-tcp', NOW))
  // Old 0.3.x helpers (schema 4) keep working.
  assert.equal(c.poll(UUID, config, '0.3.3').state !== 'helper-upgrade-required', true)
  // State with the new labels and profile survives a restore.
  const restored = new Coordinator(() => randomBytes(24).toString('hex'), () => NOW)
  restored.importState(structuredClone(c.exportState()))
  assert.equal(restored.publicSummary(config, visible).nodes[UUID].routes.telecom.label, 'CN2GIA')
  assert.equal(restored.publicSummary(config, visible).nodes[UUID].ip.score, 76)
  // Disabled nodes are not published.
  assert.deepEqual(restored.publicSummary(policy({ enabled: false, nodes: {} }), visible).nodes, {})
})

test('public summary is the server-side intersection of plugin-enabled and visitor-visible nodes', () => {
  const HIDDEN = '00000000-0000-4000-8000-000000000003'
  const DELETED = '00000000-0000-4000-8000-000000000004'
  const DISABLED = '00000000-0000-4000-8000-000000000005'
  const uuids = [UUID, OTHER, HIDDEN, DELETED, DISABLED]
  const c = new Coordinator(() => randomBytes(24).toString('hex'), () => NOW)
  const at = new Date(NOW).toISOString()
  const capture = uuid => ({ ...v5Capture(NOW, { hops: { telecom: { 1: [[3, '59.43.8.1', []]] } }, ipProfile: { ...PROFILE, fetchedAt: at } }), uuid })
  for (const uuid of uuids) {
    c.node(uuid)
    c.saveTq(c.nodes[uuid], normalizeResult(capture(uuid), uuid, 'tq-tcp', NOW))
  }
  const config = policy({ enabled: true, nodes: Object.fromEntries(uuids.map(uuid => [uuid, { enabled: uuid !== DISABLED, city: 'tq-tcp' }])) })
  // Komari shows UUID and OTHER; HIDDEN is hidden, DELETED no longer exists, DISABLED is visible but off here.
  const visible = new Set([UUID, OTHER, DISABLED])
  assert.deepEqual(Object.keys(c.publicSummary(config, visible).nodes).sort(), [UUID, OTHER].sort())
  // Newly hidden: the next anonymous request no longer returns it.
  visible.delete(OTHER)
  assert.deepEqual(Object.keys(c.publicSummary(config, visible).nodes), [UUID])
  // Private site → empty visitor set; list failure / no trusted list → null; anything else non-Set.
  for (const set of [new Set(), null, undefined, [UUID], { [UUID]: true }])
    assert.deepEqual(c.publicSummary(config, set), { schema: 1, nodes: {} })
  // Plugin globally disabled.
  assert.deepEqual(c.publicSummary(policy({ enabled: false, nodes: config.nodes }), new Set(uuids)).nodes, {})
  // No IPs, hops or credentials ever appear, even for a visible node.
  const text = JSON.stringify(c.publicSummary(config, new Set([UUID])))
  for (const secret of [...TQ_TARGETS_V5.telecom, '59.43.8.1', 'lease', 'token', 'hops', 'helperVersion', 'seenAt'])
    assert(!text.includes(secret), `public summary leaked ${secret}`)
})

test('administrator snapshot carries the IP profile and the latest lookup status', () => {
  const c = new Coordinator(() => randomBytes(24).toString('hex'), () => NOW)
  const config = policy({ enabled: true, nodes: { [UUID]: { enabled: true, city: 'tq-tcp' } } })
  const at = new Date(NOW).toISOString()
  c.node(UUID)
  c.saveTq(c.nodes[UUID], normalizeResult(v5Capture(NOW), UUID, 'tq-tcp', NOW))
  assert.equal(c.snapshot(config).nodes[UUID].ipStatus, 'not-configured')
  assert.equal(c.snapshot(config).nodes[UUID].ip, null)
  c.saveTq(c.nodes[UUID], normalizeResult(v5Capture(NOW, { ipProfile: { ...PROFILE, fetchedAt: at } }), UUID, 'tq-tcp', NOW))
  const ok = c.snapshot(config).nodes[UUID]
  assert.equal(ok.ipStatus, 'ok')
  assert.equal(ok.ip.score, 76)
  assert.equal(ok.ip.origin, 'native')
  c.saveTq(c.nodes[UUID], normalizeResult(v5Capture(NOW, { ipProfile: { source: 'net.coffee', fetchedAt: at, error: 'http-error' } }), UUID, 'tq-tcp', NOW))
  const failed = c.snapshot(config).nodes[UUID]
  assert.equal(failed.ipStatus, 'http-error')
  assert.equal(failed.ip.score, 76, 'last valid profile kept')
  assert(!JSON.stringify(failed.ip).includes(TQ_TARGETS_V5.telecom[0]))
})

test('per-node ipProfile policy is sent only to helpers that understand it', () => {
  assert.throws(() => policy({ enabled: true, nodes: { [UUID]: { enabled: true, city: 'beijing', periodMinutes: 360, ipProfile: true } } }))
  assert.throws(() => policy({ enabled: true, nodes: { [UUID]: { enabled: true, city: 'tq-tcp', ipProfile: 'yes' } } }))
  for (const [version, expected] of [['0.4.1', true], ['0.4.12', true], ['0.4.0', undefined], ['0.3.3', undefined]]) {
    const c = new Coordinator(() => randomBytes(24).toString('hex'), () => NOW)
    const job = c.poll(UUID, policy({ enabled: true, nodes: { [UUID]: { enabled: true, city: 'tq-tcp', ipProfile: true } } }), version).job
    assert.equal(job.ipProfile, expected, version)
  }
  const c = new Coordinator(() => randomBytes(24).toString('hex'), () => NOW)
  assert.equal(c.poll(UUID, policy({ enabled: true, nodes: { [UUID]: { enabled: true, city: 'tq-tcp' } } }), '0.4.1').job.ipProfile, false, 'unchecked is an explicit false')
})

test('IP profile validation and origin rules', () => {
  const at = new Date(NOW).toISOString()
  assert.equal(ipOrigin(normalizeIpProfile({ ...PROFILE, fetchedAt: at }, NOW)), 'native')
  assert.equal(ipOrigin(normalizeIpProfile({ ...PROFILE, fetchedAt: at, registeredCountryCode: 'hk' }, NOW)), 'registered-elsewhere')
  assert.equal(ipOrigin(normalizeIpProfile({ ...PROFILE, fetchedAt: at, isPublicService: true }, NOW)), 'unknown')
  assert.equal(ipOrigin(normalizeIpProfile({ ...PROFILE, fetchedAt: at, countryCode: null }, NOW)), 'unknown')
  // Net.Coffee omits is_public_service for ordinary IPs: absent is not a reason to refuse a verdict.
  assert.equal(ipOrigin(normalizeIpProfile({ ...PROFILE, fetchedAt: at, isPublicService: null }, NOW)), 'native')
  // Geolocation sources must agree; a conflict is 无法判断, a consistent other country is 注册地不同.
  assert.equal(ipOrigin(normalizeIpProfile({ ...PROFILE, fetchedAt: at, geoCountryCodes: ['us'] }, NOW)), 'native')
  assert.equal(ipOrigin(normalizeIpProfile({ ...PROFILE, fetchedAt: at, geoCountryCodes: ['jp', 'us'] }, NOW)), 'unknown')
  assert.equal(ipOrigin(normalizeIpProfile({ ...PROFILE, fetchedAt: at, countryCode: 'jp', geoCountryCodes: ['jp'] }, NOW)), 'registered-elsewhere')
  assert.equal(ipOrigin(null), null)
  assert.equal(ipOrigin(normalizeIpProfile({ source: 'net.coffee', fetchedAt: at, error: 'timeout' }, NOW)), null)
  assert.throws(() => normalizeIpProfile({ ...PROFILE, fetchedAt: at, geoCountryCodes: ['us', 'us'] }, NOW))
  assert.throws(() => normalizeIpProfile({ ...PROFILE, fetchedAt: at, geoCountryCodes: [] }, NOW))
  assert.throws(() => normalizeIpProfile({ ...PROFILE, fetchedAt: at, trustScore: 101 }, NOW))
  assert.throws(() => normalizeIpProfile({ ...PROFILE, fetchedAt: at, countryCode: 'USA' }, NOW))
  assert.throws(() => normalizeIpProfile({ ...PROFILE, fetchedAt: at, ip: '1.1.1.1' }, NOW))
  assert.throws(() => normalizeIpProfile({ source: 'net.coffee', fetchedAt: at, error: 'anything' }, NOW))
  assert.throws(() => normalizeIpProfile({ ...PROFILE, fetchedAt: at, source: 'other' }, NOW))
})

test('defaults do not schedule; names and arbitrary cities are rejected', () => {
  const { c, config } = setup()
  assert.equal(c.poll(UUID, policy({})).state, 'disabled')
  assert.throws(() => policy({ enabled: true, nodes: { Alpha: {} } }))
  assert.throws(() => c.enqueue(UUID, 'example.invalid', config))
  assert.throws(() => policy({ enabled: true, nodes: { [UUID]: { enabled: true, city: 'beijing', periodMinutes: 1 } } }))
})
test('per-node concurrency is one; authentication UUID cannot be supplied by result', () => {
  const { c, config } = setup()
  const job = c.poll(UUID, config).job
  assert(job)
  assert.equal(c.poll(UUID, config).job, null)
  assert.throws(() => c.submit(OTHER, { uuid: UUID, job_id: job.id, lease: job.lease, result: result() }, config))
})
test('fresh cache avoids probing and completed replay is idempotent', () => {
  const { c, config, advance } = setup()
  const job = c.poll(UUID, config).job
  assert.equal(submit(c, config, job).accepted, true)
  assert.equal(submit(c, config, job).duplicate, true)
  assert.equal(c.poll(UUID, config).job, null)
  advance(360 * 60000)
  assert(c.poll(UUID, config).job)
})
test('expired/replaced lease cannot overwrite a newer result', () => {
  const { c, config, advance } = setup()
  const old = c.poll(UUID, config).job
  advance(180001)
  const next = c.poll(UUID, config).job
  assert.notEqual(next.lease, old.lease)
  assert.throws(() => submit(c, config, old, result(UUID, NOW + 180001)))
  submit(c, config, next, result(UUID, NOW + 180001))
})
test('disabled or changed policy cancels old leased work', () => {
  const { c, config } = setup()
  const job = c.poll(UUID, config).job
  config.enabled = false
  assert.equal(c.poll(UUID, config).state, 'disabled')
  assert.throws(() => submit(c, config, job))
  config.enabled = true
  config.nodes[UUID].city = 'shanghai'
  assert.equal(c.poll(UUID, config).job, null)
  assert.throws(() => submit(c, config, job))
})
test('global concurrent leases never exceed four', () => {
  const { c, config } = setup()
  for (let i = 1; i <= 5; i++) {
    const uuid = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    config.nodes[uuid] = { enabled: true, city: 'beijing', periodMinutes: 360 }
    if (i <= 4)
      assert(c.poll(uuid, config).job)
    else
      assert.throws(() => c.poll(uuid, config))
  }
})
for (const [name, mutate] of [
  ['reverse direction', r => r.carriers.telecom.direction = 'cn-to-node'],
  ['arbitrary target', r => r.carriers.telecom.target = '127.0.0.1;command'],
  ['injected ASN', r => r.carriers.telecom.hops[0].asns = ['$(command)']],
  ['duplicate hops', r => r.carriers.telecom.hops.push(r.carriers.telecom.hops[0])],
  ['unknown status', r => r.carriers.telecom.status = 'made-up-success'],
  ['unexpected field', r => r.command = 'never-run'],
  ['future timestamp', r => r.collectedAt = new Date(NOW + 600000).toISOString()],
]) {
  test(`result protocol rejects ${name}`, () => {
    const value = result()
    mutate(value)
    assert.throws(() => normalizeResult(value, UUID, 'beijing', NOW))
  })
}
test('failure states are evidence, not a silent previous success', () => {
  const { c, config } = setup()
  const job = c.poll(UUID, config).job
  const value = result()
  value.carriers.telecom.status = 'timeout'
  submit(c, config, job, value)
  assert.equal(c.snapshot(config).nodes[UUID].latest.carriers.telecom.status, 'timeout')
})
test('bounded per-authenticated-node token buckets refill', () => {
  let now = NOW
  const limiter = new ClientRequestLimiter(() => now)
  for (let i = 0; i < 6; i++)
    assert.equal(limiter.take(UUID, 'poll'), 0)
  assert(limiter.take(UUID, 'poll') > 0)
  assert.equal(limiter.take(OTHER, 'poll'), 0)
  now += 5000
  assert.equal(limiter.take(UUID, 'poll'), 0)
})
test('0600 atomic state restores results and rejects corrupt state without overwriting it', () => {
  const { c, config } = setup()
  submit(c, config, c.poll(UUID, config).job)
  const root = fs.mkdtempSync(path.join(process.cwd(), 'test-results/storage-'))
  try {
    const storage = new Store(fs, path, root, c)
    storage.restore()
    assert.equal(fs.statSync(storage.file).mode & 0o777, 0o600)
    const next = setup()
    new Store(fs, path, root, next.c).restore()
    assert(next.c.snapshot(config).nodes[UUID].latest)
    fs.writeFileSync(storage.file, '{corrupt')
    assert.throws(() => new Store(fs, path, root, next.c).restore())
    assert.equal(fs.readFileSync(storage.file, 'utf8'), '{corrupt')
  }
  finally {
    fs.rmSync(root, { recursive: true })
  }
})
