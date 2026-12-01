import type { MaybeRefOrGetter } from 'vue'
import type { CarrierPingBar } from '@/composables/useNodeCarrierPingDisplay'
import type { NodePingHistoryPoint } from '@/composables/useNodePingStats'
import { computed, toValue } from 'vue'
import { getLatencyToneClass, getLossToneClass } from '@/composables/useNodeCarrierPingDisplay'
import { useNodePingDisplay } from '@/composables/useNodePingDisplay'
import { useAppStore } from '@/stores/app'
import { formatDateTime } from '@/utils/helper'

export interface ServicePingDisplay {
  task: string
  label: string
  latencyDisplay: string
  lossDisplay: string
  latencyBars: CarrierPingBar[]
  lossBars: CarrierPingBar[]
  latencyTooltip: string
  lossTooltip: string
}

function bars(task: string, label: string, history: NodePingHistoryPoint[], metric: 'latency' | 'loss', noSample: string): CarrierPingBar[] {
  return history.map((point, index) => {
    const value = point[metric]
    const text = value === null ? noSample : metric === 'latency' ? `${Math.round(value)} ms` : `${value.toFixed(1)}%`
    return {
      key: `${task}-${metric}-${point.time}-${index}`,
      className: value === null ? 'bg-muted-foreground/15' : metric === 'latency' ? getLatencyToneClass(value) : getLossToneClass(value),
      tooltip: `${label}\n${formatDateTime(point.time, 'HH:mm:ss')}\n${text}`,
    }
  })
}

/**
 * Latency/loss rows for the configured service targets (e.g. ChatGPT, YouTube).
 * Always reads the node's OWN Ping records — never a transit relay's — and shares the
 * same cache key as the card's carrier panel, so no extra request is made for direct nodes.
 * Nodes without any configured task get no rows (and therefore no view switch).
 */
export function useNodeServicePing(uuid: MaybeRefOrGetter<string>, enabled: MaybeRefOrGetter<boolean>) {
  const app = useAppStore()
  const targets = computed(() => app.servicePingTargets ?? [])
  const active = computed(() => toValue(enabled) && targets.value.length > 0)
  const display = useNodePingDisplay(uuid, { enabled: active })

  const serviceDisplays = computed<ServicePingDisplay[]>(() => {
    if (!active.value)
      return []
    const isZh = app.lang === 'zh-CN'
    const noSample = isZh ? '无采样数据' : 'No sample data'
    const tasks = display.pingStats.taskStats.value
    // Show the view only when this node has at least one configured task; then list every
    // configured target so rows stay aligned, with missing ones as "--" / 暂无数据.
    if (!targets.value.some(target => tasks.some(item => item.name === target.task)))
      return []
    const noData = isZh ? '暂无数据' : 'No data'
    return targets.value.map((target) => {
      const task = tasks.find(item => item.name === target.task)
      if (!task) {
        const empty = Array.from({ length: 20 }, (_, index) => ({ key: `${target.task}-empty-${index}`, className: 'bg-muted-foreground/10', tooltip: `${target.label}\n${noData}` }))
        return { task: target.task, label: target.label, latencyDisplay: '--', lossDisplay: '--', latencyBars: empty, lossBars: empty, latencyTooltip: `${target.label} · ${noData}`, lossTooltip: `${target.label} · ${noData}` }
      }
      const { stats } = task
      const latencyDisplay = task.hasLatency ? `${Math.round(stats.avgLatency)} ms` : '--'
      const lossDisplay = stats.hasData ? `${stats.avgLoss.toFixed(1)}%` : '--'
      return {
        task: target.task,
        label: target.label,
        latencyDisplay,
        lossDisplay,
        latencyBars: bars(target.task, target.label, stats.history, 'latency', noSample),
        lossBars: bars(target.task, target.label, stats.history, 'loss', noSample),
        latencyTooltip: `${target.label} · ${target.task}\n${isZh ? '平均延迟' : 'Average latency'} ${latencyDisplay}`,
        lossTooltip: `${target.label} · ${target.task}\n${isZh ? '平均丢包' : 'Average loss'} ${lossDisplay}`,
      }
    })
  })

  return { serviceDisplays }
}
