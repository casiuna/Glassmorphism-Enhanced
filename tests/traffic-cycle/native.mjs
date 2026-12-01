// Official localhost Komari 1.6.0, Agents, and the actual candidate ZIPs.
// No production access, history fixtures, or time changes.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const TRIAL_NODE = '00000000-0000-4000-8000-0000000000b1'
const NONEMPTY = /.+/
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const { period } = createRequire(import.meta.url)('../../companion/enhanced-traffic-cycle/counter.cjs')

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  const out = join(root, 'test-results/release/traffic-cycle')
  mkdirSync(out, { recursive: true })
  const state = mkdtempSync(join(out, 'native-'))
  const socket = net.createServer()
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
  const port = socket.address().port
  await new Promise(resolve => socket.close(resolve))
  const origin = `http://127.0.0.1:${port}`
  const endpoint = '/api/enhanced-traffic-cycle/v1'
  const backend = resolve(root, '../tools/backends/komari-1.6.0')
  const agentBinary = resolve(root, '../tools/backends/komari-agent-1.5.11')
  const env = { PATH: process.env.PATH, HOME: state, TMPDIR: state, LANG: 'C.UTF-8' }
  const username = 'simple-local-only'
  const password = `TestA1${randomBytes(24).toString('hex')}`
  const checks = []
  const db = join(state, 'data/komari.db')
  let server
  let agents = []
  let browser
  let cookie = ''
  let seq = 0
  function launch(bin, args, name) {
    const log = openSync(join(state, `${name}.PRIVATE.log`), 'a', 0o600)
    try {
      return spawn(bin, args, { cwd: state, env, stdio: ['ignore', log, log] })
    }
    finally {
      closeSync(log)
    }
  }
  function start() {
    server = launch(backend, ['--database', db, '--db-type', 'sqlite', 'server', '--listen', `127.0.0.1:${port}`], 'backend')
  }
  function startAgents(configs) {
    agents = configs.map((config, i) => launch(agentBinary, ['--config', config, '--disable-auto-update', '--disable-web-ssh', '--get-ip-addr-from-nic'], `agent-${i}`))
  }
  async function stop(child) {
    if (!child || child.exitCode !== null || child.signalCode !== null)
      return
    const exited = new Promise(resolve => child.once('exit', resolve))
    child.kill('SIGTERM')
    let timer
    await Promise.race([exited, new Promise((resolve) => {
      timer = setTimeout(resolve, 10000)
    })])
    clearTimeout(timer)
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await exited
    }
  }
  async function stopAgents() {
    await Promise.all(agents.map(stop))
    agents = []
  }
  async function request(path, data, authenticated = true) {
    const response = await fetch(origin + path, { method: data === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...(authenticated ? { 'Cookie': cookie, 'X-Enhanced-Traffic': '1' } : {}) }, body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(12000) })
    return { response, data: await response.json() }
  }
  async function api(path, data) {
    const result = await request(path, data)
    assert.equal(result.response.status, 200, path)
    assert.equal(result.data.status, 'success', path)
    return result.data.data
  }
  async function rpc(method, params = {}) {
    const result = await request('/api/rpc2', { jsonrpc: '2.0', id: ++seq, method, params })
    assert(!result.data.error, `${method}: ${JSON.stringify(result.data.error)}`)
    return result.data.result
  }
  async function wait(fn, label, ms = 20000) {
    const end = Date.now() + ms
    while (Date.now() < end) {
      try {
        const value = await fn()
        if (value)
          return value
      }
      catch { /* wait for actual startup/Agent data */ }
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    throw new Error(`readiness timeout: ${label}`)
  }
  async function upload(purpose, file) {
    const bytes = readFileSync(file)
    const info = await api('/api/admin/upload/init', { purpose, filename: file.split('/').at(-1), size: bytes.length })
    for (let offset = 0, index = 0; offset < bytes.length; offset += info.chunk_size, index++) {
      const form = new FormData()
      form.append('upload_id', info.upload_id)
      form.append('chunk_index', String(index))
      form.append('chunk_data', new Blob([bytes.subarray(offset, offset + info.chunk_size)]), 'chunk')
      const r = await fetch(`${origin}/api/admin/upload/chunk`, { method: 'POST', headers: { Cookie: cookie }, body: form })
      assert.equal(r.status, 200)
    }
    await api('/api/admin/upload/merge', { upload_id: info.upload_id })
  }
  function check(name, detail = {}) {
    checks.push({ name, ...detail })
    process.stdout.write(`${JSON.stringify(checks.at(-1))}\n`)
  }
  async function login() {
    const r = await request('/api/login', { username, password }, false)
    assert.equal(r.response.status, 200)
    cookie = r.response.headers.get('set-cookie').split(';')[0]
  }
  const assertTrialScope = rows => assert.deepEqual(Object.keys(rows), [TRIAL_NODE])
  async function snapshot() {
    const r = await request(`${endpoint}/snapshot`)
    return r.response.status === 200 && r.data.nodes?.[TRIAL_NODE] && r.data.nodes
  }
  try {
    start()
    await wait(() => api('/api/install/status'), 'fresh install')
    await api('/api/install/complete', { username, password, sitename: 'Enhanced 05 · 本地真实组件', description: 'ISOLATED actual Agent counters', metric_dsn: './data/metrics.db' })
    await wait(() => api('/api/version'), 'installed Komari')
    await login()
    assert.equal((await rpc('public:getVersion')).version, '1.6.0')
    const a = await rpc('admin:addClient', { name: 'Beta · 本地隔离' })
    const others = []
    for (let i = 0; i < 21; i++) {
      const name = i === 0 ? 'Gamma · 本地隔离' : i === 1 ? 'Beta · 对照节点' : `非试用 · ${i}`
      const node = await rpc('admin:addClient', { name })
      others.push({ ...node, name, resetDay: i + 1 })
    }
    const [b] = others
    const nativeOnly = '原生累计 · 未设置'
    const unset = await rpc('admin:addClient', { name: nativeOnly })
    // Komari generates random IDs. Re-key one fresh disposable row with the
    // lab stopped to test the exact allowlisted UUID and the unmodified ZIPs.
    await stop(server)
    execFileSync('python3', ['-c', 'import sqlite3,sys; db=sqlite3.connect(sys.argv[1]); cur=db.execute("UPDATE clients SET uuid=? WHERE uuid=?", (sys.argv[3],sys.argv[2])); assert cur.rowcount == 1; db.commit()', db, a.uuid, TRIAL_NODE])
    a.uuid = TRIAL_NODE
    start()
    await wait(() => api('/api/version'), 'lab after UUID setup')
    await login()
    assert((await rpc('public:getNodesInformation')).some(node => node.uuid === TRIAL_NODE))
    const release = join(root, 'test-results/release')
    const manifest = JSON.parse(readFileSync(join(release, 'native-artifacts.json'), 'utf8'))
    const artifacts = { plugin: join(release, manifest.artifacts.traffic.file), theme: join(release, manifest.artifacts.theme.file) }
    assert.equal(sha(artifacts.plugin), manifest.artifacts.traffic.sha256)
    assert.equal(sha(artifacts.theme), manifest.artifacts.theme.sha256)
    const trialPlugin = process.env.TRAFFIC_CYCLE_TRIAL_PLUGIN || join(root, 'test-results/simple-traffic/enhanced-traffic-cycle-0.1.0-trial-node-trial.zip')
    const trialTheme = process.env.TRAFFIC_CYCLE_TRIAL_THEME || join(root, 'test-results/simple-traffic/Glassmorphism-Enhanced-05-trial-node-trial.zip')
    assert.equal(sha(trialPlugin), 'b70b0823b4ecb59b5f371b2705ee9a91e562aff0a40d3de2429b5d0092503193')
    assert.equal(sha(trialTheme), 'de759272f1871119ff8a4ef1cf8bb95345d1e8702abd8551ca74024f6e99bd88')
    await upload('theme', trialTheme)
    await rpc('admin:editSettings', { theme: 'Enhanced' })
    const original = (await rpc('public:getPublicSettings')).theme_settings
    const configuredNodes = { [a.uuid]: { resetDay: 12 }, ...Object.fromEntries(others.map(n => [n.uuid, { resetDay: n.resetDay }])) }
    const settings = { ...original, hideEarth: true, hideGeneralCard: true, visitorInfoEnabled: false, disablePageAnimation: true, rpcTransportMode: 'http', nodeCardSize: 'comfortable', themeMode: 'light', trafficCycleConfig: JSON.stringify({ version: 1, timeZone: 'Asia/Shanghai', nodes: configuredNodes }) }
    await api('/api/admin/theme/settings?theme=Enhanced', settings)
    const assertScope = rows => assert.deepEqual(Object.keys(rows).sort(), Object.keys(configuredNodes).sort())
    async function savedNodes() {
      return JSON.parse((await rpc('public:getPublicSettings')).theme_settings.trafficCycleConfig).nodes
    }
    const agentConfigs = [a, b].map(({ token }, i) => {
      const file = join(state, `agent-${i}.PRIVATE.json`)
      writeFileSync(file, JSON.stringify({ endpoint: origin, token, interval: 1, disable_auto_update: true, disable_web_ssh: true, get_ip_addr_from_nic: true, custom_ipv4: `192.0.2.${10 + i}`, custom_ipv6: `2001:db8::${10 + i}` }), { mode: 0o600 })
      return file
    })
    async function bothAgents() {
      const latest = await rpc('common:getNodesLatestStatus')
      return latest[a.uuid]?.online && latest[b.uuid]?.online
    }
    startAgents(agentConfigs)
    await wait(bothAgents, 'both agents reporting')
    await upload('plugin', trialPlugin)
    const pluginInfo = async () => (await rpc('admin:listPlugins')).find(p => p.short === 'enhanced-traffic-cycle')
    assert.equal((await pluginInfo()).enabled, false)
    await rpc('admin:setPluginEnabled', { short: 'enhanced-traffic-cycle', enabled: true, approved: true })
    const first = await wait(snapshot, 'initial plugin snapshot')
    assert.equal((await pluginInfo()).running, true)
    assertTrialScope(first)
    assert.equal(first[a.uuid].up, 0)
    assert.equal(first[a.uuid].down, 0)
    assert.equal(first[a.uuid].resetDay, 12)
    assert.deepEqual(await savedNodes(), configuredNodes)
    const counterFile = join(state, 'data/plugin-data/enhanced-traffic-cycle/counters-v1.json')
    const readRows = () => JSON.parse(readFileSync(counterFile, 'utf8')).nodes
    assertTrialScope(readRows())
    const initial = readRows()[a.uuid]
    assert(Number.isSafeInteger(initial.lastUp) && Number.isSafeInteger(initial.lastDown))
    check('22 saved dates, exactly one initialized counter in native API and on disk', { version: '1.6.0', uuid: TRIAL_NODE, configured: 22, tracked: 1, untouched: 21 })
    // No browser or plugin HTTP calls here; only Komari's minute cron advances it.
    const scheduled = await wait(() => {
      const row = readRows()[a.uuid]
      return row.lastAt > initial.lastAt && row
    }, 'native minute cron', 75000)
    assertTrialScope(readRows())
    assert(scheduled.up >= 0 && scheduled.down >= 0)
    check('native minute scheduler advances Beta without browser, other Agent still excluded', { initialSample: initial.lastAt, scheduledSample: scheduled.lastAt, up: scheduled.up, down: scheduled.down })
    await stopAgents()
    assert(scheduled.up + scheduled.down > 0, 'test must upgrade a nonzero counter')
    await request(`${endpoint}/sync`, {})
    const was = readRows()[a.uuid]
    const pid = server.pid
    await upload('plugin', artifacts.plugin)
    const upgraded = await wait(async () => {
      const rows = await snapshot()
      return rows && Object.keys(rows).length === 22 && rows
    }, 'formal plugin in-place update')
    assertScope(upgraded)
    assertScope(readRows())
    assert.deepEqual(readRows()[a.uuid], was)
    for (const { uuid, resetDay } of others)
      assert.deepEqual([readRows()[uuid].resetDay, upgraded[uuid].up, upgraded[uuid].down], [resetDay, 0, 0])
    assert(!readRows()[unset.uuid])
    assert.equal((await pluginInfo()).running, true)
    assert.equal((await pluginInfo()).version, '0.1.1')
    check('native upgrade keeps exact existing nonzero row; 21 new rows start from zero and unconfigured node is absent', { tracked: 22, preservedUp: was.up, preservedDown: was.down })
    const beforeReplace = (await rpc('public:getPublicSettings')).theme_settings
    await upload('theme', artifacts.theme)
    const afterReplace = await rpc('public:getPublicSettings')
    assert.equal(afterReplace.theme, 'Enhanced')
    assert.deepEqual(afterReplace.theme_settings, beforeReplace)
    assert(server.pid === pid && server.exitCode === null)
    check('native theme upgrade retains all settings; neither official upload restarts the server')
    await stop(server)
    const persisted = readRows()
    start()
    await wait(() => api('/api/version'), 'restart')
    await login()
    const restored = await wait(snapshot, 'restart restored snapshot')
    assertScope(restored)
    assertScope(readRows())
    assert.deepEqual(readRows(), persisted)
    check('real Komari restart restores 22 exact saved rows', { up: restored[a.uuid].up, down: restored[a.uuid].down })
    startAgents(agentConfigs)
    await wait(bothAgents, 'both Agents reconnect')
    await request(`${endpoint}/sync`, {})
    const active = readRows()
    await wait(async () => {
      const readback = await request(`${endpoint}/sync`, {})
      if (readback.response.status !== 200)
        return false
      const rows = readRows()
      return [a.uuid, b.uuid].every(id => rows[id].up + rows[id].down > active[id].up + active[id].down) && rows
    }, 'both real Agents independently increase after the lab restart')
    assertScope(readRows())
    check('both real Agents independently increase after the lab restart; the unconfigured node remains absent')
    assert.equal((await request(`${endpoint}/snapshot`, undefined, false)).response.status, 200)
    await rpc('admin:editSettings', { private_site: true })
    await request(`${endpoint}/sync`, {})
    assert([401, 403].includes((await request(`${endpoint}/snapshot`, undefined, false)).response.status))
    await rpc('admin:editSettings', { private_site: false })
    await request(`${endpoint}/sync`, {})
    check('snapshot follows native public/private site access')
    browser = await chromium.launch({ headless: true })
    const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' })
    const separator = cookie.indexOf('=')
    await context.addCookies([{ name: cookie.slice(0, separator), value: cookie.slice(separator + 1), url: origin }])
    const page = await context.newPage()
    let trafficHistoryRequests = 0
    const pageErrors = []
    page.on('pageerror', error => pageErrors.push(error.message))
    page.on('request', (req) => {
      if (req.url().endsWith('/api/rpc2')) {
        try {
          const p = req.postDataJSON()
          if (p.method === 'public:queryMetrics' && p.params?.metric_keys?.includes('traffic.up'))
            trafficHistoryRequests++
        }
        catch {}
      }
    })
    await page.goto(origin)
    const node = page.getByRole('button', { name: '查看节点 Beta · 本地隔离 详情', exact: true })
    await expect(node.locator('[data-machine-traffic]')).toHaveAttribute('data-traffic-basis', 'billing-cycle')
    for (const { name } of others) {
      const other = page.getByRole('button', { name: `查看节点 ${name} 详情`, exact: true })
      const traffic = other.locator('[data-machine-traffic]')
      await expect(traffic).toHaveAttribute('data-traffic-basis', 'billing-cycle')
      await expect(other).not.toContainText('统计未连接')
    }
    const nativeCard = page.getByRole('button', { name: `查看节点 ${nativeOnly} 详情`, exact: true }).locator('[data-machine-traffic]')
    await expect(nativeCard).toHaveAttribute('data-traffic-basis', 'machine-cumulative')
    await expect(nativeCard).not.toHaveAttribute('data-traffic-remaining', NONEMPTY)
    await page.screenshot({ path: join(out, 'native-desktop.png'), fullPage: true })
    check('official theme and plugin work for all 22 configured nodes; unconfigured card uses native traffic')
    await page.getByRole('button', { name: 'Enhanced 管理', exact: true }).click()
    await page.getByRole('tab', { name: '节点与卡片', exact: true }).click()
    const row = page.locator(`[data-traffic-cycle-node="${a.uuid}"]`)
    for (const { uuid, resetDay } of others) {
      const other = page.locator(`[data-traffic-cycle-node="${uuid}"]`)
      await expect(other.locator('select')).toHaveValue(String(resetDay))
      await expect(other.locator('select')).toBeEnabled()
      await expect(other.locator('[data-cycle-used]')).toHaveAttribute('data-traffic-basis', 'billing-cycle')
    }
    await row.locator('select').selectOption('25')
    await row.getByRole('button', { name: '保存 Beta · 本地隔离 流量周期' }).click()
    await expect(row.getByRole('status')).toContainText('已保存并读回')
    await expect(row.locator('[data-cycle-used]')).toHaveAttribute('data-traffic-used', '0')
    await page.screenshot({ path: join(out, 'native-manager.png'), fullPage: true })
    await page.reload()
    await page.getByRole('button', { name: 'Enhanced 管理', exact: true }).click()
    await page.getByRole('tab', { name: '节点与卡片', exact: true }).click()
    await expect(row.locator('select')).toHaveValue('25')
    assert.deepEqual(await savedNodes(), { ...configuredNodes, [a.uuid]: { resetDay: 25 } })
    assertScope(await snapshot())
    assertScope(readRows())
    await page.getByRole('button', { name: '关闭', exact: true }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: join(out, 'native-mobile.png'), fullPage: true })
    assert.equal(trafficHistoryRequests, 0)
    assert.deepEqual(pageErrors, [])
    check('real theme save/reload changes only Beta; 21 dates intact; no page errors or monthly-history RPC', { trafficHistoryRequests })
    await browser.close()
    browser = undefined
    await stopAgents()
    await rpc('admin:setPluginEnabled', { short: 'enhanced-traffic-cycle', enabled: false })
    const rollbackRows = readRows()
    await upload('plugin', trialPlugin)
    await upload('theme', trialTheme)
    assert.equal((await pluginInfo()).enabled, false)
    await rpc('admin:setPluginEnabled', { short: 'enhanced-traffic-cycle', enabled: true, approved: true })
    assertTrialScope(await wait(snapshot, 'rollback restores narrow snapshot'))
    const rolled = readRows()
    assertScope(rolled)
    for (const { uuid } of others)
      assert.deepEqual(rolled[uuid], rollbackRows[uuid])
    // A last native Agent sample can still be in Komari's cache at reload.
    // It may be consumed exactly once; it must not rebase or reset the row.
    const old = rollbackRows[a.uuid]
    const next = rolled[a.uuid]
    for (const key of ['resetDay', 'periodStart', 'periodEnd', 'startedAt'])
      assert.equal(next[key], old[key])
    assert(next.lastAt >= old.lastAt)
    assert.equal(next.up - old.up, next.lastUp - old.lastUp)
    assert.equal(next.down - old.down, next.lastDown - old.lastDown)
    assert(next.up >= old.up && next.down >= old.down)
    assert.deepEqual(await savedNodes(), { ...configuredNodes, [a.uuid]: { resetDay: 25 } })
    check('isolated rollback reinstalls original ZIPs in place, preserves all rows and returns to the original scope', { stored: 22, shown: 1 })
    await rpc('admin:setPluginEnabled', { short: 'enhanced-traffic-cycle', enabled: false })
    await upload('plugin', artifacts.plugin)
    // Supply deterministic expired cycle rows only to this lab. The native
    // plugin must advance them independently at startup without a clock change.
    const rolloverFixture = readRows()
    const rolloverIds = [a.uuid, b.uuid]
    for (const id of rolloverIds) {
      const row = rolloverFixture[id]
      const prior = period(row.resetDay, row.periodStart - 1)
      rolloverFixture[id] = { ...row, periodStart: prior.start, periodEnd: prior.end, startedAt: prior.start, lastAt: prior.end - 60000, up: 500, down: 700 }
    }
    writeFileSync(counterFile, JSON.stringify({ version: 1, nodes: rolloverFixture }), { mode: 0o600 })
    await rpc('admin:setPluginEnabled', { short: 'enhanced-traffic-cycle', enabled: true, approved: true })
    const rollover = await wait(snapshot, 'expired cycle catch-up')
    assertScope(rollover)
    for (const id of rolloverIds) {
      assert.deepEqual([rollover[id].up, rollover[id].down], [0, 0])
      assert.equal(rollover[id].period.start, rolloverFixture[id].periodEnd)
    }
    const catchUpRows = readRows()
    for (const id of Object.keys(catchUpRows).filter(id => !rolloverIds.includes(id)))
      assert.deepEqual(catchUpRows[id], rolloverFixture[id])
    startAgents(agentConfigs)
    await wait(bothAgents, 'both Agents reconnect after expired cycle catch-up')
    await wait(async () => {
      await request(`${endpoint}/sync`, {})
      const rows = readRows()
      return rolloverIds.every(id => rows[id].up + rows[id].down > 0)
    }, 'both new cycles accrue traffic')
    check('native plugin advances two deterministic expired cycles with different reset days and accrues again; other rows unchanged')
    const nativeSettings = await rpc('admin:getSettings')
    assert.equal(nativeSettings.metric_rollup_hour_retention_hours, 600)
    const sha256 = Object.fromEntries(Object.entries(artifacts).map(([name, file]) => [name, sha(file)]))
    const results = { checks, passed: checks.length, failed: 0, kind: 'REAL_NATIVE_KOMARI_AGENT_PLUGIN_BROWSER', productionAccess: false, hourlyRetentionUntouched: 600, sha256 }
    writeFileSync(join(out, 'native-results.json'), JSON.stringify(results, null, 2))
    process.stdout.write(`NATIVE_RELEASE_TRAFFIC passed=${checks.length} failed=0\n`)
  }
  finally {
    if (browser)
      await browser.close()
    await stopAgents()
    await stop(server)
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
