// Explicit synthetic snapshots for browser regression; real native coverage is
// tests/traffic-cycle/native.mjs. No history fixtures or retention prerequisites.
import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { trafficPeriod } from '../../src/utils/trafficCycle'
import { installKomariFixture } from './fixtures/komari'

const A = '00000000-0000-4000-8000-000000000001'
const B = '00000000-0000-4000-8000-000000000002'
const GIB = 1024 ** 3
const NOW = '2026-11-19T15:59:30.000Z'
async function fixture(page: Page, options: { dark?: boolean, size?: string, mode?: 'up' | 'down' | 'sum' | 'min' | 'max', unavailable?: boolean, nativeClock?: boolean } = {}) {
  const state = {
    now: Date.parse(NOW),
    unavailable: !!options.unavailable,
    requests: 0,
    histories: 0,
    settings: { themeMode: options.dark ? 'dark' : 'light', hideEarth: true, hideGeneralCard: true, visitorInfoEnabled: false, rpcTransportMode: 'http', disablePageAnimation: true, nodeCardSize: options.size ?? 'compact', unknownFuture: { keep: true }, transitCarrierPingRules: 'PRESERVE', trafficCycleConfig: JSON.stringify({ version: 1, timeZone: 'Asia/Shanghai', nodes: { [A]: { resetDay: 20 }, [B]: { resetDay: 12 } } }), returnRoutesVisible: true, returnRouteConfig: JSON.stringify({ version: 1, nodes: { [A]: { manual: { unicom: { label: '10099', updatedAt: NOW }, telecom: { label: 'CN2GIA', updatedAt: NOW }, mobile: { label: 'CMI2', updatedAt: NOW } }, auto: {} } } }) } as Record<string, unknown>,
    totals: { [A]: [120 * GIB, 200 * GIB], [B]: [25 * GIB, 50 * GIB] } as Record<string, number[]>,
  }
  await installKomariFixture(page, { themeShort: 'Enhanced', loggedIn: true, dark: options.dark, hideEarth: true, firstNodeName: 'Alpha', firstNodeUuid: A, trafficNow: NOW, useNativeClock: options.nativeClock, trafficLimitType: options.mode ?? 'sum', trafficFirstNode: { traffic_limit: 1024 * GIB }, largeLifetimeTraffic: true, themeSettings: state.settings, noPingTasks: true })
  const pub = () => ({ private_site: false, sitename: 'Explicit browser fixture', theme: 'Enhanced', theme_settings: state.settings })
  await page.route('**/api/public', route => route.fulfill({ json: { status: 'success', data: pub() } }))
  await page.route('**/api/admin/theme/settings?theme=Enhanced', async (route) => {
    const next = route.request().postDataJSON()
    const oldNodes = JSON.parse(String(state.settings.trafficCycleConfig)).nodes
    const newNodes = JSON.parse(String(next.trafficCycleConfig)).nodes
    for (const id of Object.keys(newNodes)) {
      if (newNodes[id]?.resetDay !== oldNodes[id]?.resetDay)
        state.totals[id] = [0, 0]
    }
    state.settings = next
    await route.fulfill({ json: { status: 'success' } })
  })
  await page.route('**/api/rpc2', async (route) => {
    const request = route.request().postDataJSON()
    if (request.method === 'public:getPublicSettings')
      return route.fulfill({ json: { jsonrpc: '2.0', id: request.id, result: pub() } })
    if (request.method === 'public:queryMetrics' && request.params?.metric_keys?.includes('traffic.up'))
      state.histories++
    return route.fallback()
  })
  await page.route('**/api/enhanced-traffic-cycle/v1/*', async (route) => {
    state.requests++
    if (state.unavailable)
      return route.fulfill({ status: 503, json: { error: 'EXPLICIT local plugin unavailable' } })
    const config = JSON.parse(String(state.settings.trafficCycleConfig)).nodes
    const nodes = Object.fromEntries(Object.entries(config).map(([uuid, value]) => {
      const day = (value as { resetDay: number }).resetDay
      return [uuid, { resetDay: day, period: trafficPeriod(day, state.now), asOf: state.now, startedAt: state.now - 60000, up: state.totals[uuid]?.[0] ?? 0, down: state.totals[uuid]?.[1] ?? 0 }]
    }))
    return route.fulfill({ json: { version: 1, timeZone: 'Asia/Shanghai', nodes } })
  })
  return state
}
const card = (page: Page) => page.getByRole('button', { name: '查看节点 Alpha 详情', exact: true })
async function manager(page: Page) {
  await page.getByRole('button', { name: 'Enhanced 管理', exact: true }).click()
  await page.getByRole('tab', { name: '节点与卡片', exact: true }).click()
}
for (const size of ['mini', 'compact', 'comfortable', 'large']) {
  for (const width of [390, 1440]) {
    for (const dark of [false, true]) {
      test(`same card layout and CU/CT/CM ${size} ${width} ${dark}`, async ({ page }, info) => {
        await page.setViewportSize({ width, height: 900 })
        const state = await fixture(page, { size, dark })
        await page.goto('/')
        const node = card(page)
        const quota = node.locator('[data-machine-traffic]')
        await expect(quota).toHaveAttribute('data-traffic-used', String(320 * GIB))
        const before = (await node.boundingBox())!
        const routes = node.locator('[data-return-carrier]')
        expect(await routes.evaluateAll(es => es.map(e => e.getAttribute('data-return-carrier')))).toEqual(['unicom', 'telecom', 'mobile'])
        const boxes = await routes.evaluateAll(es => es.map((e) => {
          const b = e.getBoundingClientRect()
          return { y: b.y, h: b.height, w: b.width }
        }))
        expect(new Set(boxes.map(b => b.y)).size).toBe(1)
        expect(boxes.every(b => b.h === 16 && b.w > 0)).toBe(true)
        for (const [i, color] of ['red', 'blue', 'green'].entries())
          await expect(routes.nth(i).locator('[data-carrier-marker]')).toHaveClass(new RegExp(`bg-${color}-`))
        await expect(node).not.toContainText(/下次重置|距离重置|倒计时/)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        state.unavailable = true
        await page.reload()
        await expect(quota).toContainText('统计未连接')
        const after = (await node.boundingBox())!
        expect(after.height).toBe(before.height)
        expect(after.width).toBe(before.width)
        expect(state.histories).toBe(0)
        await page.screenshot({ path: info.outputPath('layout.png'), fullPage: true })
      })
    }
  }
}
for (const [mode, expected] of [['up', 120], ['down', 200], ['sum', 320], ['max', 200], ['min', 120]] as const) {
  test(`unchanged ${mode} quota percentage and remaining`, async ({ page }) => {
    const state = await fixture(page, { mode })
    await page.goto('/')
    const quota = card(page).locator('[data-machine-traffic]')
    await expect(quota).toHaveAttribute('data-traffic-used', String(expected * GIB))
    await expect(quota).toHaveAttribute('data-traffic-remaining', String((1024 - expected) * GIB))
    await expect(quota).toHaveAttribute('data-traffic-percentage', String(expected / 1024 * 100))
    expect(state.histories).toBe(0)
  })
}
test('selector changes one configured node and preserves the other counter and date across reload', async ({ page }, info) => {
  const state = await fixture(page)
  await page.goto('/')
  await manager(page)
  const row = page.locator(`[data-traffic-cycle-node="${A}"]`)
  const other = page.locator(`[data-traffic-cycle-node="${B}"]`)
  await expect(other.locator('[data-cycle-used]')).toHaveAttribute('data-traffic-used', String(75 * GIB))
  await expect(other.locator('select')).toBeEnabled()
  await row.locator('select').selectOption('25')
  await row.getByRole('button', { name: '保存 Alpha 流量周期' }).click()
  await expect(row.getByRole('status')).toContainText('已保存并读回')
  await expect(row.locator('[data-cycle-used]')).toHaveAttribute('data-traffic-used', '0')
  await expect(row).toContainText('从启用时开始统计')
  await expect(other.locator('[data-cycle-used]')).toHaveAttribute('data-traffic-used', String(75 * GIB))
  expect(JSON.parse(String(state.settings.trafficCycleConfig)).nodes[B]).toEqual({ resetDay: 12 })
  await expect(other.locator('select')).toHaveValue('12')
  expect(state.settings.unknownFuture).toEqual({ keep: true })
  expect(state.settings.transitCarrierPingRules).toBe('PRESERVE')
  await page.screenshot({ path: info.outputPath('manager.png'), fullPage: true })
  await page.reload()
  await manager(page)
  await expect(page.locator(`[data-traffic-cycle-node="${A}"] select`)).toHaveValue('25')
  expect(state.histories).toBe(0)
})
test('an unconfigured node keeps its native display without waiting for the plugin', async ({ page }) => {
  const state = await fixture(page, { unavailable: true })
  state.settings.trafficCycleConfig = JSON.stringify({ version: 1, timeZone: 'Asia/Shanghai', nodes: { [A]: { resetDay: 20 } } })
  await page.goto('/')
  await expect(card(page).locator('[data-machine-traffic]')).toContainText('统计未连接')
  const other = page.getByRole('button', { name: '查看节点 香港边缘节点-超长名称布局测试 详情', exact: true })
  const traffic = other.locator('[data-machine-traffic]')
  await expect(traffic).toHaveAttribute('data-traffic-basis', 'machine-cumulative')
  await expect(other).not.toContainText('统计未连接')
})
test('midnight immediately displays zero then accepts the new server increment', async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) })
  const state = await fixture(page, { nativeClock: true })
  await page.goto('/')
  const quota = card(page).locator('[data-machine-traffic]')
  await expect(quota).toHaveAttribute('data-traffic-used', String(320 * GIB))
  state.now = Date.parse('2026-11-20T00:00:01+08:00')
  state.totals[A] = [0, 0]
  await page.clock.runFor(32000)
  await expect(quota).toHaveAttribute('data-traffic-used', '0')
  const other = page.getByRole('button', { name: '查看节点 香港边缘节点-超长名称布局测试 详情', exact: true })
  await expect(other.locator('[data-machine-traffic]')).toHaveAttribute('data-traffic-used', String(75 * GIB))
  state.now += 60000
  state.totals[A] = [GIB, 2 * GIB]
  await page.clock.runFor(31000)
  await expect(quota).toHaveAttribute('data-traffic-used', String(3 * GIB))
  expect(state.histories).toBe(0)
})
