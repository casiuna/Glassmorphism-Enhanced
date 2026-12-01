import type { ManagementDraft, ProbePolicy } from '@/utils/enhancedManagement'
import type { PublicIpProfile } from '@/utils/routeProbePublic'
import type { ProbeSnapshot } from '@/utils/routeProbeSnapshot'
import type { PublicInfo } from '@/utils/rpc'
import { requirePermission } from '@/services/auth.service'
import { requestManager } from '@/services/request.service'
import { getSharedApi } from '@/utils/api'
import { managementChanges, parseProbePolicy, PROBE_SHORT, stableValue, THEME_SHORT } from '@/utils/enhancedManagement'
import { mergeIpProfileTags } from '@/utils/nodeIpProfile'
import { parseProbeSnapshot } from '@/utils/routeProbeSnapshot'
import { getSharedRpc } from '@/utils/rpc'

interface NativePlugin { short: string, version: string, enabled: boolean, running: boolean }
interface PluginHealth { schema: number, version: string, storage: string }
export interface EnhancedManagementState {
  public: PublicInfo
  komariVersion: string
  themeVersion: string | null
  plugin: NativePlugin | null
  config: Record<string, unknown> | null
  policy: ProbePolicy | null
  snapshot: ProbeSnapshot
  health: PluginHealth | null
  /** Blocks editing: policy, health or version problems. */
  error: string | null
  /** Informational: probe results unreadable or partly skipped; editing stays available. */
  warning: string | null
}
const ROOT = '/api/enhanced-route-probe/v1'
let saving = false

async function authorize() {
  if (!(await requirePermission('advancedTools', { force: true })).granted)
    throw new Error('需要重新登录管理员账户；未发送配置修改')
}
async function resource(name: 'health' | 'snapshot', signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(`${ROOT}/${name}`, { credentials: 'same-origin', headers: { 'X-Enhanced-Route': '1' }, signal, redirect: 'error' })
  if (!response.ok)
    throw new Error('插件未运行、权限不足或协议不兼容')
  const text = await response.text()
  if (text.length > 4194304)
    throw new Error('插件响应超过限制')
  return JSON.parse(text)
}
async function fetchState(signal?: AbortSignal): Promise<EnhancedManagementState> {
  const rpc = getSharedRpc()
  const [publicInfo, version, plugins, themes] = await Promise.all([
    rpc.getPublicSettings(),
    rpc.getPublicVersion(),
    rpc.getClient().call<NativePlugin[]>('admin:listPlugins', {}, signal),
    getSharedApi().getThemes(signal),
  ])
  const plugin = (plugins ?? []).find(p => p.short === PROBE_SHORT) ?? null
  const state: EnhancedManagementState = { public: publicInfo, komariVersion: version.version, themeVersion: (themes ?? []).find(t => t.short === THEME_SHORT)?.version ?? null, plugin, config: null, policy: null, snapshot: { nodes: {} }, health: null, error: null, warning: null }
  if (!plugin)
    return state
  const config = await rpc.getClient().call<{ data: Record<string, unknown> }>('admin:getPluginConfiguration', { short: PROBE_SHORT }, signal)
  state.config = config.data
  // Three separate stages so one failure is named precisely and only real blockers lock the panel.
  try {
    state.policy = parseProbePolicy(config.data)
  }
  catch (cause) {
    state.error = `插件策略无效：${cause instanceof Error ? cause.message : '无法解析'}。请到官方后台检查回程插件的节点策略 JSON；未改动任何配置。`
    return state
  }
  if (!plugin.running)
    return state
  try {
    const h = await resource('health', signal) as PluginHealth
    if (h.schema !== 1 || h.version !== plugin.version || !['healthy', 'unavailable'].includes(h.storage))
      throw new Error('version')
    state.health = h
  }
  catch {
    state.error = '插件健康检查失败：插件未运行、版本与后台不一致或协议不兼容。请检查插件版本；未改动任何配置。'
    return state
  }
  try {
    state.snapshot = parseProbeSnapshot(await resource('snapshot', signal), { isolate: true })
    const skipped = state.snapshot.invalid?.length ?? 0
    if (skipped)
      state.warning = `有 ${skipped} 个节点的探测结果格式无法识别，已跳过显示（不当作已检测）；不影响修改设置。`
  }
  catch {
    // Probe evidence is display-only here; it must never lock policy or theme edits.
    state.snapshot = { nodes: {} }
    state.warning = '探测结果暂时无法读取，已按「未检测」处理，不当作已检测；不影响修改设置。'
  }
  return state
}
export async function loadEnhancedManagement(): Promise<EnhancedManagementState> {
  await authorize()
  return requestManager.run('enhanced:management:load', signal => fetchState(signal), { retryAttempts: 0 })
}
export async function enqueueTqProbe(uuid: string): Promise<void> {
  await authorize()
  const response = await fetch(`${ROOT}/enqueue`, {
    method: 'POST',
    credentials: 'same-origin',
    redirect: 'error',
    headers: { 'X-Enhanced-Route': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ uuid, city: 'tq-tcp' }),
  })
  if (!response.ok || (await response.json()).queued !== true)
    throw new Error('无法排队探测；请检查节点授权或稍后重试')
}
export function managementFingerprint(state: EnhancedManagementState): string {
  return stableValue({ theme: state.public.theme, settings: state.public.theme_settings, version: state.themeVersion, plugin: state.plugin, config: state.config })
}
async function putPlugin(data: Record<string, unknown>, signal?: AbortSignal) {
  await getSharedRpc().getClient().call('admin:setPluginConfiguration', { short: PROBE_SHORT, data }, signal)
}
async function compensate(before: EnhancedManagementState, next: ReturnType<typeof managementChanges>) {
  return requestManager.run('enhanced:management:compensate', async (signal) => {
    const current = await fetchState(signal)
    let conflicted = false
    if (stableValue(current.config) === stableValue(next.plugin))
      await putPlugin(before.config!, signal)
    else if (stableValue(current.config) !== stableValue(before.config))
      conflicted = true
    if (current.public.theme === before.public.theme && stableValue(current.public.theme_settings) === stableValue(next.theme))
      await getSharedApi().updateThemeSettings(THEME_SHORT, before.public.theme_settings, signal)
    else if (current.public.theme !== before.public.theme || stableValue(current.public.theme_settings) !== stableValue(before.public.theme_settings))
      conflicted = true
    const restored = await fetchState(signal)
    if (conflicted || managementFingerprint(restored) !== managementFingerprint(before))
      throw new Error('补偿遇到配置冲突或读取校验失败')
  }, { retryAttempts: 0 })
}
export async function saveEnhancedManagement(expected: EnhancedManagementState, draft: ManagementDraft): Promise<EnhancedManagementState> {
  if (saving)
    throw new Error('另一次保存尚未结束，请稍后刷新')
  saving = true
  try {
    await authorize()
    return await requestManager.run('enhanced:management:write', async (signal) => {
      const before = await fetchState(signal)
      if (managementFingerprint(before) !== managementFingerprint(expected))
        throw new Error('配置已被其他操作修改，请刷新后再确认；本次未写入')
      if (before.public.theme !== THEME_SHORT || before.komariVersion !== '1.6.0' || !before.plugin?.running || !before.config || !before.policy || !before.health || before.health.storage !== 'healthy')
        throw new Error('需要正在运行的兼容插件及当前 Enhanced 主题；未写入')
      const next = managementChanges(before.public.theme_settings, before.config, draft)
      try {
        if (stableValue(next.theme) !== stableValue(before.public.theme_settings))
          await getSharedApi().updateThemeSettings(THEME_SHORT, next.theme, signal)
        if (stableValue(next.plugin) !== stableValue(before.config))
          await putPlugin(next.plugin, signal)
        const after = await fetchState(signal)
        if (after.public.theme !== THEME_SHORT || stableValue(after.public.theme_settings) !== stableValue(next.theme) || stableValue(after.config) !== stableValue(next.plugin) || after.error)
          throw new Error('保存后读取校验失败')
        return after
      }
      catch {
        try {
          await compensate(before, next)
        }
        catch {
          throw new Error('保存失败，且无法完整补偿或检测到其他改动；未强行覆盖。请保留当前页面并到官方后台核对。')
        }
        throw new Error('保存失败；已恢复原有主题与插件配置并读取确认')
      }
    }, { retryAttempts: 0, timeout: 30000 })
  }
  finally {
    saving = false
  }
}
export async function enableEnhancedPlugin(): Promise<EnhancedManagementState> {
  await authorize()
  await requestManager.run('enhanced:management:enable', async (signal) => {
    const state = await fetchState(signal)
    if (!state.plugin || state.komariVersion !== '1.6.0' || state.public.theme !== THEME_SHORT)
      throw new Error('请先用统一 CLI 安装兼容的 Enhanced 主题与插件')
    await getSharedRpc().getClient().call('admin:setPluginEnabled', { short: PROBE_SHORT, enabled: true, approved: true }, signal)
  }, { retryAttempts: 0 })
  const result = await loadEnhancedManagement()
  if (!result.plugin?.running || !result.health)
    throw new Error('插件启用后仍未通过健康读取，请检查官方后台')
  return result
}

// ── IP profile → native node tags (administrator action) ────────────────────────────────
const CLIENT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function readClientTags(uuid: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch(`/api/admin/client/${encodeURIComponent(uuid)}`, { credentials: 'same-origin', signal, redirect: 'error' })
  if (!response.ok)
    throw new Error('无法读取该节点当前标签；未写入')
  const body = await response.json() as { data?: { tags?: unknown }, tags?: unknown }
  const client = body?.data ?? body
  const tags = client?.tags
  if (tags !== undefined && tags !== null && typeof tags !== 'string')
    throw new Error('节点标签格式无法识别；未写入')
  return typeof tags === 'string' ? tags : ''
}

/**
 * Writes the automatic IP score/type into the node's own Komari tags, so visitors see it under
 * Komari's native visibility (hidden nodes stay hidden). Reads fresh tags first, replaces only
 * IP score/type tags, writes with the logged-in administrator's session and verifies by readback.
 */
export async function syncIpProfileTags(uuid: string, ip: Pick<PublicIpProfile, 'score' | 'origin'>): Promise<{ before: string, after: string, changed: boolean }> {
  await authorize()
  if (!CLIENT_UUID.test(uuid))
    throw new Error('节点 UUID 无效；未写入')
  if (ip.score === null && (ip.origin === null || ip.origin === 'unknown'))
    throw new Error('该节点没有可写入的 IP 分数或类型')
  return requestManager.run(`enhanced:ip-tags:${uuid}`, async (signal) => {
    const before = await readClientTags(uuid, signal)
    const after = mergeIpProfileTags(before, ip.score, ip.origin)
    if (after === before)
      return { before, after, changed: false }
    await getSharedRpc().getClient().call('admin:editClient', { uuid, tags: after }, signal)
    if (await readClientTags(uuid, signal) !== after)
      throw new Error('写入后读回的标签不一致；请到官方后台核对该节点标签')
    return { before, after, changed: true }
  }, { retryAttempts: 0 })
}
