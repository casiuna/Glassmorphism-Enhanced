// Real local Komari 1.6.0 + local Agent; traceroute is ALWAYS a local fixture.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  const out = resolve(process.env.ENHANCED_ACCEPTANCE_OUT || join(root, 'test-results'))
  mkdirSync(out, { recursive: true })
  mkdirSync(join(root, 'test-results'), { recursive: true })
  const state = mkdtempSync(join(out, 'route-lab-'))
  chmodSync(state, 0o700)
  const backend = resolve(root, '../tools/backends/komari-1.6.0')
  const short = 'enhanced-route-probe'
  const themeShort = JSON.parse(readFileSync(join(root, 'komari-theme.json'), 'utf8')).short
  const pluginVersion = JSON.parse(readFileSync(join(root, 'companion/enhanced-route-probe/komari-plugin.json'), 'utf8')).version
  const helperVersion = JSON.parse(readFileSync(join(root, 'companion/helper/helper-version.json'), 'utf8')).version
  const reports = []
  let server
  let agent
  let browser
  let cookie = ''
  let seq = 0
  const username = 'route-trial-only'
  const password = `TestA1${randomBytes(24).toString('hex')}`
  const socket = net.createServer()
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
  const port = socket.address().port
  await new Promise(resolve => socket.close(resolve))
  const origin = `http://127.0.0.1:${port}`
  const endpoint = `${origin}/api/${short}/v1`
  const isolatedEnv = { PATH: process.env.PATH, HOME: state, TMPDIR: state, LANG: 'C.UTF-8' }
  async function request(path, data, authenticated = true, custom = {}) {
    const response = await fetch(path.startsWith('http') ? path : origin + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(authenticated ? { 'Cookie': cookie, 'X-Enhanced-Route': '1' } : {}), ...custom },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(15000),
    })
    let payload = null
    try {
      payload = await response.json()
    }
    catch { /* Non-JSON is a failed contract, never manufacture a response. */ }
    return { response, payload }
  }
  async function api(path, data) {
    const { response, payload } = await request(path, data)
    assert.equal(response.status, 200, path)
    assert.equal(payload?.status, 'success', path)
    return payload.data
  }
  async function rpc(method, params = {}) {
    const { response, payload } = await request('/api/rpc2', { jsonrpc: '2.0', id: ++seq, method, params })
    assert.equal(response.status, 200, method)
    assert(!payload?.error, `${method}: RPC failure code ${payload?.error?.code ?? 'unknown'}`)
    return payload.result
  }
  async function ready(path, condition = () => true) {
    for (let i = 0; i < 80; i++) {
      try {
        const { response, payload } = await request(path, undefined, false)
        if (response.status === 200 && condition(payload))
          return
      }
      catch { /* Bounded readiness; never converts a failed assertion into pass. */ }
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw new Error('isolated backend readiness failed')
  }
  function startServer() {
    const log = openSync(join(state, 'backend.log'), 'a', 0o600)
    server = spawn(backend, ['--database', join(state, 'data/komari.db'), '--db-type', 'sqlite', 'server', '--listen', `127.0.0.1:${port}`], { cwd: state, env: isolatedEnv, stdio: ['ignore', log, log] })
  }
  async function stop(child) {
    if (!child || child.exitCode !== null)
      return
    child.kill('SIGTERM')
    await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 5000))])
    if (child.exitCode === null) {
      child.kill('SIGKILL')
      await new Promise(resolve => child.once('exit', resolve))
    }
  }
  async function check(name, fn) {
    await fn()
    reports.push({ name, passed: true })
    process.stdout.write(`PASS ${name}\n`)
  }
  async function login() {
    const { response, payload } = await request('/api/login', { username, password }, false)
    assert.equal(payload?.status, 'success', 'isolated login')
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? ''
    assert(cookie, 'isolated session cookie')
  }
  async function configure(uuid, enabled = true) {
    await rpc('admin:setPluginConfiguration', { short, data: { enabled, nodes: JSON.stringify({ [uuid]: { enabled: true, city: 'beijing', periodMinutes: 360 } }) } })
  }
  async function upload(purpose, file) {
    const zip = readFileSync(file)
    const upload = await api('/api/admin/upload/init', { purpose, filename: file.split('/').at(-1), size: zip.length })
    assert(upload.upload_id && upload.chunk_size)
    for (let offset = 0, index = 0; offset < zip.length; offset += upload.chunk_size, index++) {
      const form = new FormData()
      form.append('upload_id', upload.upload_id)
      form.append('chunk_index', String(index))
      form.append('chunk_data', new Blob([zip.subarray(offset, offset + upload.chunk_size)]), 'chunk')
      const response = await fetch(`${origin}/api/admin/upload/chunk`, { method: 'POST', headers: { Cookie: cookie }, body: form, signal: AbortSignal.timeout(15000) })
      assert.equal(response.status, 200)
    }
    await api('/api/admin/upload/merge', { upload_id: upload.upload_id })
  }
  try {
    startServer()
    await ready('/api/install/status')
    await check('fresh isolated installation and exact backend version', async () => {
      assert.equal((await api('/api/install/status')).required, true)
      await api('/api/install/complete', { username, password, sitename: 'Enhanced isolated trial', description: 'Local fixture-only test', metric_dsn: 'sqlite://./data/metrics.db' })
      await ready('/api/version')
      await login()
      assert.equal((await api('/api/version')).version, '1.6.0')
    })
    let client
    let other
    await check('native plugin ZIP upload, identification and permission approval', async () => {
      await upload('plugin', join(root, `test-results/release/enhanced-route-probe-${pluginVersion}.zip`))
      await rpc('admin:setPluginEnabled', { short, enabled: true, approved: true })
      assert((await rpc('admin:listPlugins')).some(plugin => plugin.short === short && plugin.enabled))
    })
    await check('sandbox storage and administrator-only result authentication', async () => {
      const health = await request(`${endpoint}/health`)
      assert.equal(health.response.status, 200)
      assert.equal(health.payload?.storage, 'healthy')
      assert.equal((await request(`${endpoint}/snapshot`, undefined, false)).response.status, 403)
      assert.equal((await request(`${endpoint}/poll`, { token: 'invalid-fixture-token' }, false)).response.status, 401)
    })
    await check('isolated client identities; defaults dispatch nothing', async () => {
      const created = await request('/api/admin/client/add', { name: 'Fixture Alpha' })
      const createdOther = await request('/api/admin/client/add', { name: 'Fixture Other' })
      client = created.payload?.data ?? created.payload
      other = createdOther.payload?.data ?? createdOther.payload
      assert(client.uuid && client.token && other.uuid && other.token)
      const poll = await request(`${endpoint}/poll`, { token: client.token }, false)
      assert.equal(poll.response.status, 200)
      assert.equal(poll.payload.state, 'disabled')
      assert.equal(poll.payload.job, null)
    })
    await check('real local Agent, no Ping tasks/SSH/update/external-IP discovery', async () => {
      const file = join(state, 'agent.json')
      writeFileSync(file, JSON.stringify({ endpoint: origin, token: client.token, interval: 1, disable_auto_update: true, disable_web_ssh: true, get_ip_addr_from_nic: true, custom_ipv4: '192.0.2.10', custom_ipv6: '2001:db8::10' }), { mode: 0o600 })
      const log = openSync(join(state, 'agent.log'), 'a', 0o600)
      agent = spawn(resolve(root, '../tools/backends/komari-agent-1.5.11'), ['--config', file, '--disable-auto-update', '--disable-web-ssh', '--get-ip-addr-from-nic'], { cwd: state, env: isolatedEnv, stdio: ['ignore', log, log] })
      for (let i = 0; i < 50; i++) {
        const latest = await rpc('common:getNodesLatestStatus')
        if (latest[client.uuid])
          return
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      throw new Error('local Agent did not report actual metrics')
    })
    await check('official plugin configuration enables only the exact UUID', async () => {
      await configure(client.uuid)
      assert.equal((await rpc('admin:getPluginConfiguration', { short })).data.enabled, true)
    })
    await check('queue rejects arbitrary fields/targets and mismatched city', async () => {
      assert.equal((await request(`${endpoint}/enqueue`, { uuid: client.uuid, city: 'beijing', command: 'never-execute' })).response.status, 400)
      assert.equal((await request(`${endpoint}/enqueue`, { uuid: client.uuid, city: 'example.invalid' })).response.status, 400)
      assert.equal((await request(`${endpoint}/enqueue`, { uuid: client.uuid, city: 'beijing' })).response.status, 200)
    })
    const tokenFile = join(state, 'agent-token')
    const configFile = join(state, 'helper.json')
    writeFileSync(tokenFile, client.token, { mode: 0o600 })
    writeFileSync(configFile, JSON.stringify({ panel: origin, uuid: client.uuid, tokenFile, enabled: true, allowLoopback: true }), { mode: 0o600 })
    const installed = join(state, `helper-${helperVersion}`)
    await check('helper archive validates and installs into a private versioned prefix', async () => {
      const installedPackage = spawnSync('python3', [join(root, 'tests/companion/install_archive.py'), join(root, `test-results/release/enhanced-route-helper-${helperVersion}.tar.gz`), join(state, 'helper-package'), installed], { encoding: 'utf8' })
      assert.equal(installedPackage.status, 0, 'local archive installer failed')
    })
    const runHelper = (fixtures = 'tests/companion/fixtures') => spawnSync('python3', [join(installed, 'enhanced_route_helper.py'), '--config', configFile, '--once', '--fixture-dir', join(root, fixtures)], { encoding: 'utf8' })
    await check('real helper process: fixture -> native Agent identity -> leased result', async () => {
      const run = runHelper()
      assert.equal(run.status, 0, `redacted helper exit ${run.status}`)
      assert.equal(run.stdout.trim(), 'fixture-accepted')
      const snapshot = (await request(`${endpoint}/snapshot`)).payload
      assert.equal(snapshot.nodes[client.uuid].latest.source, 'fixture')
      assert.deepEqual(snapshot.nodes[client.uuid].latest.carriers.telecom.hops[0].asns, [4134])
      assert(!JSON.stringify(snapshot).includes(client.token))
    })
    await check('rename preserves UUID cache without rerunning collection or changing tags', async () => {
      await request(`/api/admin/client/${client.uuid}/edit`, { name: 'Renamed Fixture Alpha', tags: 'USER_KEEP;upstream:Fixture Other' })
      const run = runHelper()
      assert.equal(run.status, 0)
      assert.equal(run.stdout.trim(), 'completed')
      assert((await request(`${endpoint}/snapshot`)).payload.nodes[client.uuid].latest)
    })
    await check('cross-node impersonation, anonymous enqueue and cross-site admin denied', async () => {
      assert.equal((await request(`${endpoint}/result`, { token: other.token, uuid: client.uuid, job_id: 'x', lease: 'x', result: {} }, false)).response.status, 400)
      assert.equal((await request(`${endpoint}/enqueue`, { uuid: client.uuid, city: 'beijing' }, false)).response.status, 403)
      assert.equal((await request(`${endpoint}/snapshot`, undefined, true, { 'Sec-Fetch-Site': 'cross-site' })).response.status, 403)
    })
    const settings = { themeMode: 'light', hideEarth: true, visitorInfoEnabled: false, rpcTransportMode: 'http', dataUpdateInterval: 60, disablePageAnimation: true, returnRoutesVisible: true, returnRouteAutoEnabled: true, returnRouteCompanionEnabled: true, returnRouteTtlHours: 24, transitCarrierPingRules: 'KEEP_RULE', returnRouteConfig: '{"version":1,"nodes":{}}' }
    await check('native theme ZIP upload, activation and managed settings', async () => {
      const hash = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim()
      await upload('theme', process.env.ENHANCED_THEME_ZIP || join(root, `komari-theme-Glassmorphism-build-${hash}.zip`))
      await api(`/api/admin/theme/set?theme=${themeShort}`)
      await api(`/api/admin/theme/settings?theme=${themeShort}`, settings)
    })
    browser = await chromium.launch({ headless: true })
    const context = await browser.newContext()
    const equals = cookie.indexOf('=')
    await context.addCookies([{ name: cookie.slice(0, equals), value: cookie.slice(equals + 1), url: origin }])
    const page = await context.newPage()
    await page.route(url => url.origin !== origin, route => route.abort())
    const node = page.locator(`[data-route-node="${client.uuid}"]`)
    await check('installed theme keeps fixture out of valid summary and marks authenticated diagnostics explicitly', async () => {
      await page.goto(origin)
      await expect(page.getByRole('button', { name: '查看节点 Renamed Fixture Alpha 详情', exact: true })).toBeVisible()
      await expect(node).toHaveCount(0)
      await page.getByRole('button', { name: 'Enhanced 管理', exact: true }).click()
      await page.locator('[data-optional-companion] > summary').click()
      await page.getByRole('combobox', { name: '管理节点 UUID', exact: true }).selectOption(client.uuid)
      await expect(page.locator('[data-helper-status]')).toContainText('模拟 fixture')
      await expect(page.locator('[data-enhanced-versions]')).toContainText(pluginVersion)
      await page.screenshot({ path: join(out, 'real-1.6.0-fixture-admin.png'), fullPage: true })
      await page.getByRole('button', { name: '关闭', exact: true }).click()
    })
    await check('real backend managed-setting save preserves manual priority and unrelated fields', async () => {
      settings.returnRouteConfig = JSON.stringify({ version: 1, nodes: { [client.uuid]: { manual: { telecom: { label: '手动覆盖', updatedAt: new Date().toISOString() } } } } })
      await api(`/api/admin/theme/settings?theme=${themeShort}`, settings)
      await page.reload()
      await expect(node.locator('[data-return-carrier="telecom"]')).toContainText('手动覆盖')
      await expect(node.locator('[data-return-carrier="unicom"]')).toHaveCount(0)
      const publicData = await api('/api/public')
      assert.equal(publicData.theme_settings.transitCarrierPingRules, 'KEEP_RULE')
      const actualClient = (await request(`/api/admin/client/${client.uuid}`)).payload
      assert.equal((actualClient.data ?? actualClient).tags, 'USER_KEEP;upstream:Fixture Other')
    })
    await check('schema2 helper archive -> native UUID/lease -> independent TCP/UDP persisted results', async () => {
      const before = (await request(`${endpoint}/snapshot`)).payload.nodes[client.uuid].latest
      assert.equal(before.schema, 1, 'legacy schema was exercised first')
      await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(before.collectedAt) + 60050 - Date.now())))
      assert.equal((await request(`${endpoint}/enqueue`, { uuid: client.uuid, city: 'beijing' })).response.status, 200)
      const config = JSON.parse(readFileSync(configFile, 'utf8'))
      writeFileSync(configFile, JSON.stringify({ ...config, probeProtocols: ['udp', 'tcp'], addressFamily: 4, cymruEnabled: false, cymruConsent: false, prefixHints: true }), { mode: 0o600 })
      const run = runHelper('tests/companion/fixtures/v2')
      assert.equal(run.status, 0, `redacted schema2 helper exit ${run.status}`)
      assert.equal(run.stdout.trim(), 'fixture-accepted')
      const latest = (await request(`${endpoint}/snapshot`)).payload.nodes[client.uuid].latest
      assert.equal(latest.schema, 2)
      assert.equal(latest.source, 'fixture')
      assert.deepEqual(latest.protocols, ['udp', 'tcp'])
      assert.notDeepEqual(latest.carriers.telecom.udp.hops, latest.carriers.telecom.tcp.hops)
      assert.deepEqual(latest.carriers.mobile.tcp.hops[0].asns, [])
      assert.deepEqual(latest.carriers.mobile.tcp.hops[0].prefixHints, ['CMI'])
      assert(!JSON.stringify(latest).includes(client.token))
    })
    await check('schema2 keeps native cross-node authentication and guest privacy boundaries', async () => {
      const latest = (await request(`${endpoint}/snapshot`)).payload.nodes[client.uuid].latest
      assert.equal((await request(`${endpoint}/result`, { token: other.token, uuid: client.uuid, job_id: 'c'.repeat(48), lease: 'd'.repeat(48), result: latest }, false)).response.status, 400)
      assert.equal((await request(`${endpoint}/snapshot`, undefined, false)).response.status, 403)
    })
    await check('real installed UI exposes protocol disagreement and administrator-only evidence; manual stays first', async () => {
      await page.reload()
      await expect(node.locator('[data-return-carrier="telecom"]')).toContainText('手动覆盖')
      await expect(node.locator('[data-return-carrier="mobile"]')).toHaveCount(0)
      await page.getByRole('button', { name: 'Enhanced 管理', exact: true }).click()
      await page.locator('[data-optional-companion] > summary').click()
      await page.getByRole('combobox', { name: '管理节点 UUID', exact: true }).selectOption(client.uuid)
      const proof = page.getByRole('dialog').locator('[data-protocol-evidence]')
      await expect(proof).toBeVisible()
      await expect(proof.locator('[data-protocol-trace]')).toHaveCount(6)
      await expect(proof).toContainText('模拟 fixture')
      await expect(proof.locator('[data-protocol-carrier="telecom"]')).toContainText('TCP/UDP 骨干分歧或目标不同（未合并）')
    })
    await check('TTL expiration via browser clock; manual result does not expire', async () => {
      settings.returnRouteTtlHours = 1
      await api(`/api/admin/theme/settings?theme=${themeShort}`, settings)
      await page.addInitScript(() => {
        const nativeNow = Date.now
        Date.now = () => nativeNow() + 2 * 3600000
      })
      await page.reload()
      await expect(node.locator('[data-return-carrier="telecom"]')).toContainText('手动覆盖')
      await expect(node.locator('[data-return-carrier="unicom"]')).toHaveCount(0)
      await page.getByRole('button', { name: 'Enhanced 管理', exact: true }).click()
      await page.locator('[data-optional-companion] > summary').click()
      await page.getByRole('combobox', { name: '管理节点 UUID', exact: true }).selectOption(client.uuid)
      await expect(page.getByRole('dialog').locator('[data-protocol-evidence]')).toContainText('expired')
    })
    await check('anonymous theme keeps manual settings but never fetches private snapshot', async () => {
      const guest = await browser.newPage()
      await guest.route(url => url.origin !== origin, route => route.abort())
      let privateRequests = 0
      guest.on('request', (request) => {
        if (request.url().includes('/enhanced-route-probe/'))
          privateRequests++
      })
      await guest.goto(origin)
      const publicLine = guest.locator(`[data-route-node="${client.uuid}"]`)
      await expect(publicLine.locator('[data-return-carrier="telecom"]')).toHaveText('手动覆盖')
      await expect(publicLine.locator('[data-return-carrier]')).toHaveCount(1)
      await expect(publicLine.locator('summary,pre,time,[data-route-details]')).toHaveCount(0)
      await expect(guest.getByRole('button', { name: 'Enhanced 管理', exact: true })).toHaveCount(0)
      assert.equal(privateRequests, 0)
      await guest.close()
    })
    await check('results persist over a real backend restart', async () => {
      await stop(agent)
      await stop(server)
      startServer()
      await ready('/api/version')
      await login()
      assert.equal((await request(`${endpoint}/snapshot`)).payload.nodes[client.uuid].latest.source, 'fixture')
      assert.equal((await request(`${endpoint}/snapshot`)).payload.nodes[client.uuid].latest.schema, 2)
    })
    await check('new bounded ASN diagnostics persist in native private storage; malformed counters reject atomically', async () => {
      await configure(client.uuid, false)
      const before = (await request(`${endpoint}/checkpoint`)).payload.nodes[client.uuid]
      const changed = structuredClone(before)
      // Explicit synthetic metadata on an already marked fixture; not WHOIS
      // activity or production evidence. This exercises native storage gates.
      assert.equal(changed.latest.source, 'fixture')
      changed.latest.carriers.telecom.udp.asnLookup = { enabled: true, queries: 1, cacheHits: 0, failures: 3, queryFailures: 1, notQueried: 2, budgetExhausted: 1 }
      const accepted = await request(`${endpoint}/restore-node`, { uuid: client.uuid, node: changed })
      assert.equal(accepted.response.status, 200)
      assert.deepEqual((await request(`${endpoint}/snapshot`)).payload.nodes[client.uuid].latest, changed.latest)
      const invalid = structuredClone(changed)
      invalid.latest.carriers.telecom.udp.asnLookup.budgetExhausted = 81
      assert.equal((await request(`${endpoint}/restore-node`, { uuid: client.uuid, node: invalid })).response.status, 400)
      assert.deepEqual((await request(`${endpoint}/snapshot`)).payload.nodes[client.uuid].latest, changed.latest)
      await stop(server)
      startServer()
      await ready('/api/version')
      await login()
      assert.deepEqual((await request(`${endpoint}/snapshot`)).payload.nodes[client.uuid].latest, changed.latest)
    })
    await check('per-node poll bursts are rate limited', async () => {
      const statuses = []
      for (let i = 0; i < 8; i++)
        statuses.push((await request(`${endpoint}/poll`, { token: client.token }, false)).response.status)
      assert(statuses.includes(429))
    })
    await check('disable stops dispatch; native plugin uninstall removes routes', async () => {
      await configure(client.uuid, false)
      assert.equal((await request(`${endpoint}/poll`, { token: client.token }, false)).payload.state, 'disabled')
      await rpc('admin:setPluginEnabled', { short, enabled: false })
      await rpc('admin:deletePlugin', { short })
      assert(!(await rpc('admin:listPlugins')).some(plugin => plugin.short === short))
      assert.notEqual((await request(`${endpoint}/health`)).response.status, 200)
    })
  }
  catch (error) {
    reports.push({ name: 'integration failure', passed: false, error: String(error.message).slice(0, 300) })
    console.error('FAIL', String(error.message).slice(0, 300))
    process.exitCode = 1
  }
  finally {
    await browser?.close()
    await stop(agent)
    await stop(server)
    const report = { backend: '1.6.0', stateRoot: state, realTracerouteExecuted: false, checks: reports, passed: reports.filter(r => r.passed).length, failed: reports.filter(r => !r.passed).length }
    writeFileSync(join(out, 'companion-integration.json'), `${JSON.stringify(report, null, 2)}\n`)
    process.stdout.write(`INTEGRATION passed=${report.passed} failed=${report.failed}\n`)
  }
}
main().catch(() => {
  console.error('isolated integration setup failed')
  process.exitCode = 1
})
