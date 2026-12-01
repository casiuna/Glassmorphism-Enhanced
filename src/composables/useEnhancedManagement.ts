import type { MaybeRefOrGetter } from 'vue'
import type { EnhancedManagementState } from '@/services/enhancedManagement.service'
import type { ManagementDraft } from '@/utils/enhancedManagement'
import { computed, onMounted, onScopeDispose, ref, shallowRef, toValue, watch } from 'vue'
import { enableEnhancedPlugin, enqueueTqProbe, loadEnhancedManagement, saveEnhancedManagement, syncIpProfileTags } from '@/services/enhancedManagement.service'
import { useAppStore } from '@/stores/app'
import { useNodesStore } from '@/stores/nodes'
import { helperPresence, nodeBootstrapCommand, TQ_CITY, TQ_PERIOD } from '@/utils/enhancedManagement'

export function useEnhancedManagement(active: MaybeRefOrGetter<boolean> = true) {
  const app = useAppStore()
  const nodes = useNodesStore()
  const state = shallowRef<EnhancedManagementState | null>(null)
  const selected = ref('')
  const draft = ref<ManagementDraft | null>(null)
  const busy = ref(false)
  const dirty = ref(false)
  const confirmed = ref(false)
  const error = ref('')
  const notice = ref('')
  const now = ref(Date.now())
  let timer: ReturnType<typeof setInterval> | undefined
  let disposed = false
  let hydrating = false
  const choices = computed(() => {
    const all = new Map(nodes.nodes.map(n => [n.uuid, n.name]))
    for (const uuid of [...Object.keys(state.value?.policy?.nodes ?? {}), ...Object.keys(state.value?.snapshot.nodes ?? {})]) {
      if (!all.has(uuid))
        all.set(uuid, uuid)
    }
    return Array.from(all, ([uuid, name]) => ({ uuid, name }))
  })
  function hydrate() {
    const data = state.value
    if (!data || !selected.value)
      return
    hydrating = true
    const policy = data.policy?.nodes[selected.value]
    const manual = app.returnRouteConfig.document.nodes[selected.value]?.manual
    draft.value = {
      uuid: selected.value,
      globalEnabled: data.policy?.enabled ?? false,
      nodeEnabled: policy?.enabled ?? false,
      city: policy?.city ?? TQ_CITY,
      periodMinutes: policy?.periodMinutes ?? TQ_PERIOD,
      ttlHours: app.returnRouteTtlHours,
      displayEnabled: app.returnRoutesVisible && app.returnRouteAutoEnabled && app.returnRouteCompanionEnabled,
      ipProfile: policy?.ipProfile === true,
      manual: { telecom: manual?.telecom?.label ?? '', unicom: manual?.unicom?.label ?? '', mobile: manual?.mobile?.label ?? '' },
    }
    dirty.value = false
    confirmed.value = false
    hydrating = false
  }
  function adopt(data: EnhancedManagementState) {
    if (disposed)
      return
    state.value = data
    app.publicSettings = data.public
    if (!choices.value.some(n => n.uuid === selected.value))
      selected.value = choices.value[0]?.uuid ?? ''
    hydrate()
  }
  async function refresh() {
    if (busy.value || !toValue(active))
      return
    busy.value = true
    error.value = ''
    try {
      adopt(await loadEnhancedManagement())
    }
    catch {
      state.value = null
      error.value = '无法读取集中管理；请确认管理员登录、Komari 1.6.0 和插件安装状态。'
    }
    finally {
      busy.value = false
    }
  }
  async function save() {
    if (!state.value || !draft.value || !confirmed.value || busy.value)
      return
    busy.value = true
    error.value = ''
    notice.value = ''
    try {
      adopt(await saveEnhancedManagement(state.value, draft.value))
      notice.value = '已保存并读取确认；其他节点策略及原有主题设置保留。'
    }
    catch (cause) {
      error.value = cause instanceof Error ? cause.message : '保存失败，请刷新核对'
    }
    finally {
      busy.value = false
    }
  }
  async function enable() {
    if (!confirmed.value || busy.value)
      return
    busy.value = true
    error.value = ''
    try {
      adopt(await enableEnhancedPlugin())
      notice.value = '插件服务已启用；采集仍遵循现有全局/节点开关。'
    }
    catch {
      error.value = '插件未能启用，请查看官方后台；没有绕过权限审批。'
    }
    finally {
      busy.value = false
    }
  }
  const allowedTq = computed(() => state.value?.policy?.enabled && state.value.policy.nodes[selected.value]?.enabled && state.value.policy.nodes[selected.value]?.city === TQ_CITY)
  async function enqueue() {
    if (busy.value || !confirmed.value || dirty.value || !allowedTq.value)
      return
    busy.value = true
    error.value = ''
    notice.value = ''
    try {
      await enqueueTqProbe(selected.value)
      confirmed.value = false
      notice.value = '已排队，等待该节点 Helper 下一次轮询；不是探测成功。'
    }
    catch (cause) {
      error.value = cause instanceof Error ? cause.message : '无法排队探测'
    }
    finally {
      busy.value = false
    }
  }
  watch(selected, hydrate)
  watch(() => toValue(active), (enabled) => {
    if (enabled)
      void refresh()
  })
  watch(draft, () => {
    if (!hydrating) {
      dirty.value = true
      confirmed.value = false
    }
  }, { deep: true, flush: 'sync' })
  watch(() => app.privateFeaturesAllowed, (allowed) => {
    if (!allowed) {
      state.value = null
      draft.value = null
    }
  })
  onMounted(() => {
    void refresh()
    timer = setInterval(() => {
      now.value = Date.now()
      if (!dirty.value)
        void refresh()
    }, 30000)
  })
  onScopeDispose(() => {
    disposed = true
    clearInterval(timer)
  })
  const selectedProbe = computed(() => state.value?.snapshot.nodes[selected.value])
  const presence = computed(() => helperPresence(selectedProbe.value, now.value, state.value?.policy?.nodes[selected.value]?.city === TQ_CITY))
  const command = computed(() => nodeBootstrapCommand(window.location.origin, selected.value))
  const lastResult = computed(() => selectedProbe.value?.tq?.collectedAt ?? Object.values(selectedProbe.value?.auto ?? {}).map(v => v.collectedAt).sort().at(-1) ?? '尚无回报')
  // IP profile: shown per node; writing it into native tags is a separate, confirmed action.
  const ipProfile = computed(() => selectedProbe.value?.ip ?? null)
  const ipConfirmed = ref(false)
  watch(selected, () => {
    ipConfirmed.value = false
  })
  const IP_STATUS_TEXT: Record<string, string> = {
    'ok': '最近一次查询成功',
    'not-configured': '该节点 Helper 私有配置未启用 ipProfile，尚未查询',
    'helper-upgrade-required': '该节点 Helper 仍是 0.3.x，需升级到 0.4.x 才会查询',
    'http-error': '最近一次查询被拒绝或返回 HTTP 错误（可能被 Net.Coffee 限制）；保留上次有效值',
    'timeout': '最近一次查询超时；保留上次有效值',
    'transport-failed': '最近一次查询连接失败；保留上次有效值',
    'invalid-response': '最近一次查询返回无法识别的内容；保留上次有效值',
    'no-public-ipv4': '拿不到本机公网 IPv4（NAT 机器请在私有配置填写 publicIPv4）',
  }
  const ipStatusText = computed(() => {
    const status = selectedProbe.value?.ipStatus
    return status ? IP_STATUS_TEXT[status] ?? `状态：${status}` : '尚无该节点的 TQ 探测记录'
  })
  async function syncIpTags() {
    const ip = ipProfile.value
    if (busy.value || !ip || !ipConfirmed.value)
      return
    busy.value = true
    error.value = ''
    notice.value = ''
    try {
      const result = await syncIpProfileTags(selected.value, ip)
      ipConfirmed.value = false
      notice.value = result.changed ? `已写入节点标签并读回确认：${result.after}` : '节点标签已是最新，无需写入。'
    }
    catch (cause) {
      error.value = cause instanceof Error ? cause.message : '写入节点标签失败；请到官方后台核对'
    }
    finally {
      busy.value = false
    }
  }
  return { state, selected, draft, busy, dirty, confirmed, error, notice, choices, selectedProbe, presence, command, lastResult, refresh, save, enable, allowedTq, enqueue, ipProfile, ipConfirmed, ipStatusText, syncIpTags }
}
