// Native Komari 1.6.0 API / Agent test in a private loopback lab only.
// Historical inserts use the existing guarded SYNTHETIC fixture, never production.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { resolve } from 'node:path'
import process from 'node:process'
import { createJiti } from 'jiti'

const NATIVE_FATAL = /SIGBUS:|SIGSEGV:|fatal error:/
async function main() {
  const root = process.cwd()
  const jiti = createJiti(import.meta.url, { alias: { '@': resolve(root, 'src') } })
  const { trafficAccounting } = await jiti.import(resolve(root, 'src/utils/trafficAccounting.ts'))
  const { resolveTrafficMetrics, TRAFFIC_METRICS, trafficPeriod } = await jiti.import(resolve(root, 'src/utils/trafficCycle.ts'))
  const out = resolve(root, 'test-results/v121/traffic-retention-fix-20261117')
  mkdirSync(out, { recursive: true })
  mkdirSync(resolve(root, 'test-results/full'), { recursive: true })
  const state = mkdtempSync(resolve(root, 'test-results/full/native-lab-retention-'))
  chmodSync(state, 0o700)
  const checks = []
  const username = 'isolated-retention-admin'
  const password = `TestA1${randomBytes(24).toString('hex')}`
  let cookie = ''
  let seq = 0
  let agent
  const listener = net.createServer()
  await new Promise(r => listener.listen(0, '127.0.0.1', r))
  const port = listener.address().port
  await new Promise(r => listener.close(r))
  const origin = `http://127.0.0.1:${port}`
  const env = { PATH: process.env.PATH, HOME: state, TMPDIR: state, LANG: 'C.UTF-8' }
  async function request(path, data, authenticated = true) {
    const response = await fetch(origin + path, { method: data === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...(authenticated ? { Cookie: cookie } : {}) }, body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(15000) })
    const payload = await response.json()
    return { response, payload }
  }
  async function rpc(method, params = {}, authenticated = true) {
    const { response, payload } = await request('/api/rpc2', { jsonrpc: '2.0', id: ++seq, method, params }, authenticated)
    assert.equal(response.status, 200)
    assert(!payload.error, `${method}: native error code ${payload.error?.code}`)
    return payload.result
  }
  async function check(name, fn) {
    await fn()
    checks.push({ name, passed: true })
    process.stdout.write(`PASS ${name}\n`)
  }
  async function stop(child) {
    if (!child || child.exitCode !== null)
      return
    child.kill('SIGTERM')
    await Promise.race([new Promise(r => child.once('exit', r)), new Promise(r => setTimeout(r, 5000))])
    if (child.exitCode === null) {
      child.kill('SIGKILL')
      await new Promise(r => child.once('exit', r))
    }
  }
  const logger = openSync(resolve(state, 'backend.PRIVATE.log'), 'a', 0o600)
  const server = spawn(resolve(root, '../tools/backends/komari-1.6.0'), ['--database', resolve(state, 'data/komari.db'), '--db-type', 'sqlite', 'server', '--listen', `127.0.0.1:${port}`], { cwd: state, env, stdio: ['ignore', logger, logger] })
  try {
    for (let i = 0; i < 100; i++) {
      try {
        await request('/api/install/status', undefined, false)
        break
      }
      catch {
        if (i === 99)
          throw new Error('native isolated readiness failed')
        await new Promise(r => setTimeout(r, 100))
      }
    }
    const installed = await request('/api/install/complete', { username, password, sitename: 'ISOLATED RETENTION LAB', description: 'SYNTHETIC HISTORY ONLY', metric_dsn: './data/metrics.db' }, false)
    assert.equal(installed.payload.status, 'success')
    // First install changes the native router asynchronously. An install response
    // alone is not a readiness signal for /api/login.
    for (let i = 0; i < 100; i++) {
      try {
        const ready = await request('/api/version', undefined, false)
        if (ready.response.status === 200 && ready.payload.data?.version === '1.6.0')
          break
      }
      catch { /* The setup-only router may still be active. */ }
      if (i === 99)
        throw new Error('native normal router readiness failed')
      await new Promise(r => setTimeout(r, 100))
    }
    const login = await request('/api/login', { username, password }, false)
    assert.equal(login.payload.status, 'success')
    cookie = login.response.headers.get('set-cookie')?.split(';')[0] ?? ''
    assert(cookie)
    await check('exact native Komari version/build, private loopback, no production connection', async () => {
      const version = await rpc('public:getVersion')
      assert.equal(version.version, '1.6.0')
      assert.equal(version.hash, '1b76b7ad5bc3de6529bb7f0577069b4ac241fec3')
    })
    const initial = await rpc('admin:listMetricDefinitions')
    await check('four native metric definitions exist with actual one-day default', async () => {
      assert.equal(initial.filter(d => TRAFFIC_METRICS.includes(d.name)).length, 4)
      for (const key of TRAFFIC_METRICS) assert.equal(initial.find(d => d.name === key).retention_days, 1)
    })
    await check('anonymous cannot change retention and can read public definitions', async () => {
      const denied = await request('/api/rpc2', { jsonrpc: '2.0', id: ++seq, method: 'admin:updateMetricDefinition', params: { name: 'traffic.up', retention_days: 35 } }, false)
      assert(denied.response.status === 403 || denied.payload.error)
      assert.equal((await rpc('public:listMetricDefinitions', {}, false)).find(d => d.name === 'traffic.up').retention_days, 1)
    })
    const aResult = await request('/api/admin/client/add', { name: 'Fixture Beta' })
    const bResult = await request('/api/admin/client/add', { name: 'Fixture Other UUID' })
    const a = aResult.payload.data ?? aResult.payload
    const b = bResult.payload.data ?? bResult.payload
    assert(a.uuid && a.token && b.uuid)
    writeFileSync(resolve(state, 'agent.PRIVATE.json'), JSON.stringify({ endpoint: origin, token: a.token, interval: 1, disable_auto_update: true, disable_web_ssh: true, get_ip_addr_from_nic: true, custom_ipv4: '192.0.2.10', custom_ipv6: '2001:db8::10' }), { mode: 0o600 })
    const agentlog = openSync(resolve(state, 'agent.PRIVATE.log'), 'a', 0o600)
    agent = spawn(resolve(root, '../tools/backends/komari-agent-1.5.11'), ['--config', resolve(state, 'agent.PRIVATE.json'), '--disable-auto-update', '--disable-web-ssh', '--get-ip-addr-from-nic'], { cwd: state, env, stdio: ['ignore', agentlog, agentlog] })
    let latest
    await check('real local Agent writes native counters independently of history policy', async () => {
      for (let i = 0; i < 80; i++) {
        latest = (await rpc('common:getNodesLatestStatus'))[a.uuid]
        if (latest && Number.isFinite(latest.net_total_up))
          return
        await new Promise(r => setTimeout(r, 100))
      }
      throw new Error('local Agent metrics absent')
    })
    await check('native closed-minute persistence initializes label metadata before history fixture', async () => {
      // Agent RAM metrics can be available before the first minute is sealed.
      // Read-only readiness in THIS private lab; never add fake native metadata.
      const probe = 'import sqlite3,sys;from pathlib import Path;p=Path(sys.argv[1]);assert any(x.startswith("native-lab-retention-") for x in p.parts);c=sqlite3.connect("file:"+str(p)+"?mode=ro",uri=True);print(c.execute("SELECT COUNT(*) FROM metric_label_sets WHERE labels=?",("{}",)).fetchone()[0]);c.close()'
      for (let i = 0; i < 150; i++) {
        const metadata = spawnSync('python3', ['-c', probe, resolve(state, 'data/metrics.db')], { encoding: 'utf8' })
        if (metadata.status === 0 && Number(metadata.stdout.trim()) > 0)
          return
        await new Promise(r => setTimeout(r, 500))
      }
      throw new Error('native persisted label metadata readiness failed')
    })
    const seed = spawnSync('python3', [resolve(root, 'tests/full/seed_traffic_fixture.py'), '--database', resolve(state, 'data/metrics.db'), '--node-a', a.uuid, '--node-b', b.uuid], { cwd: root, encoding: 'utf8' })
    assert.equal(seed.status, 0, `guarded local synthetic history seed: ${seed.stderr}`)
    const historySeed = JSON.parse(seed.stdout)
    writeFileSync(resolve(state, 'fixture-summary.json'), seed.stdout)
    const fixtureVerify = () => {
      const r = spawnSync('python3', [resolve(root, 'tests/full/seed_traffic_fixture.py'), '--database', resolve(state, 'data/metrics.db'), '--node-a', a.uuid, '--node-b', b.uuid, '--verify', resolve(state, 'fixture-summary.json')], { cwd: root, encoding: 'utf8' })
      assert.equal(r.status, 0, 'retained historical rows fingerprint unchanged')
    }
    await check('guarded SYNTHETIC history is stored in real native metric tables', async () => {
      assert(historySeed)
      fixtureVerify()
    })
    for (const name of TRAFFIC_METRICS) {
      await check(`official updateMetricDefinition ${name} 1 -> 35 with exact readback`, async () => {
        const response = await rpc('admin:updateMetricDefinition', { name, retention_days: 35 })
        assert.equal(response.retention_days, 35)
        const after = await rpc('admin:listMetricDefinitions')
        assert.equal(after.find(d => d.name === name).retention_days, 35)
        assert.deepEqual(after.filter(d => !TRAFFIC_METRICS.includes(d.name)), initial.filter(d => !TRAFFIC_METRICS.includes(d.name)))
        assert.equal(server.exitCode, null)
        fixtureVerify()
      })
    }
    await check('official global hour 800 is compatible in isolated lab but triggers Store reload path', async () => {
      const previous = await rpc('admin:getSettings')
      assert.equal(previous.metric_rollup_hour_retention_hours, 600)
      const reply = await rpc('admin:editSettings', { metric_rollup_hour_retention_hours: 800 })
      assert(!reply?.restart_required)
      assert.equal((await rpc('admin:getSettings')).metric_rollup_hour_retention_hours, 800)
      assert.equal(server.exitCode, null)
      fixtureVerify()
    })
    const now = Date.now()
    const period = trafficPeriod(new Date(now + 8 * 3600000).getUTCDate(), now)
    const params = { entity_id: a.uuid, metric_keys: [...TRAFFIC_METRICS], start: new Date(period.start - 3600000).toISOString(), end: new Date(now - 1).toISOString(), aggregation_by_metric: { 'traffic.up': 'sum', 'traffic.down': 'sum', 'net.total.up': 'last', 'net.total.down': 'last' }, max_points: 4096, fill_empty: false }
    const real = await rpc('public:queryMetrics', params)
    await check('actual native history response computes complete cycle, sum/last and reset-aware fixture', async () => {
      const snapshot = resolveTrafficMetrics(real, a.uuid, period, now)
      assert.equal(snapshot.status, 'ready')
      const expected = key => real.series.find(s => s.metric_key === key).points.filter(p => Date.parse(p.time) >= period.start && Date.parse(p.time) < now).reduce((v, p) => v + p.value, 0)
      assert.equal(snapshot.up, expected('traffic.up'))
      assert.equal(snapshot.down, expected('traffic.down'))
      assert(snapshot.up >= 2 * 1024 ** 3 && snapshot.down >= 4 * 1024 ** 3)
      for (const mode of ['up', 'down', 'sum', 'max', 'min']) {
        const x = trafficAccounting({ ...latest, traffic_limit: 1024 ** 4, traffic_limit_type: mode }, 17, snapshot)
        assert(x.ready && x.remaining !== null && x.machineUp === latest.net_total_up)
      }
    })
    await check('missing real baseline remains insufficient while actual Agent machine totals stay visible', async () => {
      const older = trafficPeriod(12, now)
      const data = await rpc('public:queryMetrics', { ...params, start: new Date(older.start - 3600000).toISOString() })
      const snapshot = resolveTrafficMetrics(data, a.uuid, older, now)
      assert.equal(snapshot.status, 'insufficient')
      assert.equal(snapshot.diagnostic, 'baseline-missing')
      const view = trafficAccounting({ ...latest, traffic_limit: 1024 ** 4 }, 12, snapshot)
      assert.equal(view.directionUp, latest.net_total_up)
      assert.equal(view.used, null)
      assert.equal(view.remaining, null)
      assert.equal(view.percentage, null)
    })
    await check('UUID identity remains isolated under native metric query and cycle resolver', async () => {
      const other = await rpc('public:queryMetrics', { ...params, entity_id: b.uuid })
      assert(other.series.every(s => s.entity_id === b.uuid))
      assert.equal(resolveTrafficMetrics(other, a.uuid, period, now).status, 'insufficient')
      fixtureVerify()
    })
    await check('bounded local identity/read traffic observes no SIGBUS, not a root-cause clearance', async () => {
      for (let i = 0; i < 12; i++) await rpc('public:getMe')
      assert.equal(server.exitCode, null)
      assert(!NATIVE_FATAL.test(readFileSync(resolve(state, 'backend.PRIVATE.log'), 'utf8')))
    })
    writeFileSync(resolve(out, 'native-retention-results.json'), JSON.stringify({ source: 'real isolated native backend/API/Agent; SYNTHETIC local history explicitly guarded', checks, passed: checks.length, failed: 0, productionAccess: false, productionHour800Applied: false, sigbusRootCauseCleared: false, build: '1b76b7ad5bc3de6529bb7f0577069b4ac241fec3' }, null, 2))
    process.stdout.write(`NATIVE_RETENTION passed=${checks.length} failed=0\n`)
  }
  catch (error) {
    writeFileSync(resolve(out, 'native-retention-failure.json'), JSON.stringify({ checks, passed: checks.length, failed: 1, error: String(error).replaceAll(password, '[REDACTED]').replaceAll(cookie || 'COOKIE_NOT_SET', '[REDACTED]') }, null, 2))
    throw error
  }
  finally {
    await stop(agent)
    await stop(server)
  }
}
main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`)
  process.exitCode = 1
})
