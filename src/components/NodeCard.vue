<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import type { NodeData } from '@/stores/nodes'
import { Icon } from '@iconify/vue'
import { useIntersectionObserver } from '@vueuse/core'
import { computed, ref, useTemplateRef } from 'vue'
import NodeHeaderTags from '@/components/NodeHeaderTags.vue'
import NodeReturnRoutes from '@/components/NodeReturnRoutes.vue'
import { CardX } from '@/components/ui/card-x'
import { DataTooltip } from '@/components/ui/data-tooltip'
import { ProgressThin } from '@/components/ui/progress-thin'

import { useNodeCarrierPingSource } from '@/composables/useNodeCarrierPingSource'
import { useNodePublicIpProfile } from '@/composables/useNodePublicIpProfile'
import { useNodeServicePing } from '@/composables/useNodeServicePing'
import { useNodeTraffic } from '@/composables/useNodeTraffic'
import { useAppStore } from '@/stores/app'
import { formatBytesPerSecondWithConfig, formatBytesWithConfig, formatDateTime, getStatus, getUptimeDays } from '@/utils/helper'
import { ipScoreLevel, ipScoreTone, ipTypeTone, parseNodeIpProfile } from '@/utils/nodeIpProfile'
import { getDiskPercentage, getMemoryPercentage, hasTrafficLimit } from '@/utils/nodeMetricsHelper'
import { getOSImage, getOSName } from '@/utils/osImageHelper'
import { getRegionCode, getRegionDisplayName } from '@/utils/regionHelper'
import { ipNetworkLabel, publicIpTypeLabel } from '@/utils/routeProbePublic'
import { formatCurrencyValue, formatPriceWithCycle, getDaysUntilExpired, getExpireStatus, getRemainingValue, isFreePrice, parseTags } from '@/utils/tagHelper'

const props = withDefaults(defineProps<{
  node: NodeData
  reduceMotion?: boolean
  pingEnabled?: boolean
}>(), {
  reduceMotion: false,
  pingEnabled: true,
})
const emit = defineEmits<{
  click: []
  pingClick: []
}>()
const appStore = useAppStore()

function handleKeyboardOpen(event: KeyboardEvent) {
  if (event.key !== 'Enter' && event.key !== ' ')
    return
  event.preventDefault()
  emit('click')
}

interface RemainingInfoTag {
  icon: string
  text?: string
  prefix?: string
  value?: string
  unit?: string
  className?: string
}

const NODE_METRIC_ICONS = {
  cpu: 'tabler:cpu',
  memory: 'icon-park-outline:memory',
  disk: 'tabler:server-2',
  traffic: 'tabler:arrows-transfer-up-down',
} as const

const isMiniNodeCard = computed(() => appStore.nodeCardSize === 'mini')
const nodeCardXSize = computed(() => appStore.nodeCardSize === 'large' ? 'large' : 'medium')
const nodeCardContentClass = computed(() => appStore.nodeCardSize === 'large' ? 'gap-4' : isMiniNodeCard.value ? 'gap-2' : 'gap-3')
// The card fills its grid row; the content column grows so the ping panel sits on the bottom edge.
const nodeCardContentPaddingClass = computed(() => ['flex flex-1 flex-col', isMiniNodeCard.value && 'pb-2'])
// One shared surface per section; columns are separated by hairlines instead
// of nested boxes so the card reads lighter without losing any field.
const nodeCardMetricBoxClass = computed(() => isMiniNodeCard.value
  ? 'px-1.5'
  : appStore.nodeCardSize === 'compact' ? 'px-2' : 'px-2.5')
const nodeCardSectionClass = computed(() => isMiniNodeCard.value ? 'py-1' : 'py-1.5')
const nodeCardRouteRowClass = computed(() => isMiniNodeCard.value ? 'px-1.5 py-1' : 'px-2 py-1.5')
// The route panel is a fixed slot whenever route display is enabled, so cards
// with and without probe results keep the same height.
const routePanelVisible = computed(() => appStore.returnRoutesVisible)
// Header row (延迟 / 丢包 + view switch) sits above both columns; these classes size the
// row area so the overall panel keeps its previous height for three rows.
// Fixed header height; labels and the 三网/中转 | 服务 switch share one 18px slot,
// so text-only and switch headers are exactly the same height.
const nodeCardPingHeaderClass = computed(() => {
  if (appStore.nodeCardSize === 'large' || appStore.nodeCardSize === 'comfortable')
    return 'h-7 px-2.5 pt-1.5'
  return isMiniNodeCard.value ? 'h-5 px-1.5 pt-0.5' : 'h-6 px-2 pt-1'
})
const nodeCardCarrierPingPanelClass = computed(() => {
  if (appStore.nodeCardSize === 'large')
    return 'h-[108px] px-2.5 pb-2 pt-1.5'
  if (appStore.nodeCardSize === 'comfortable')
    return 'h-[100px] px-2.5 pb-2 pt-1.5'
  if (isMiniNodeCard.value)
    return 'h-[78px] px-1.5 pb-1 pt-1'
  return 'h-[92px] px-2 pb-1.5 pt-1.5'
})

// Manual tags (IP:97 / 原生IP …) always win; otherwise the plugin's automatic Net.Coffee result.
const autoIp = useNodePublicIpProfile(() => props.node.uuid)
const ipProfile = computed(() => {
  const manual = parseNodeIpProfile(parseTags(props.node.tags).map(tag => tag.text))
  const auto = autoIp.value
  const autoType = publicIpTypeLabel(auto)
  const score = manual.score ?? auto?.score ?? null
  return {
    score,
    scoreLevel: score === null ? null : ipScoreLevel(score),
    type: manual.type ?? autoType,
    scoreSource: manual.score !== null ? 'manual' : score !== null ? 'auto' : null,
    typeSource: manual.type ? 'manual' : autoType ? 'auto' : null,
    // 住宅 / 机房 after the type pill; skipped when a manual 机房IP / 家宽IP tag already says it.
    network: manual.type === '机房' || manual.type === '家宽' ? null : ipNetworkLabel(auto),
  }
})
const ipAutoDetail = computed(() => {
  const ip = autoIp.value
  if (!ip)
    return ''
  const traits = [ip.isResidential && '家宽', ip.isDatacenter && '机房', ip.isVpn && 'VPN', ip.isProxy && '代理', ip.isTor && 'Tor'].filter(Boolean).join(' · ')
  const network = [ip.asn ? `AS${ip.asn}` : '', ip.isp ?? ''].filter(Boolean).join(' ')
  return [network, traits, `Net.Coffee 自动 · ${ip.fetchedAt.slice(0, 10)}`].filter(Boolean).join('\n')
})

const formatBytes = (bytes: number) => formatBytesWithConfig(bytes, appStore.byteDecimals)
const formatBytesPerSecond = (bytes: number) => formatBytesPerSecondWithConfig(bytes, appStore.byteDecimals)
const offlineTime = computed(() => formatDateTime(props.node.time))

const cpuStatus = computed(() => getStatus(props.node.cpu ?? 0))
const memPercentage = computed(() => getMemoryPercentage(props.node))
const memStatus = computed(() => getStatus(memPercentage.value))
const swapTooltip = computed(() => {
  const used = formatBytes(Math.max(0, props.node.swap ?? 0))
  const total = Math.max(0, props.node.swap_total ?? 0)
  return total > 0 ? `Swap 已用 ${used} / 总计 ${formatBytes(total)}` : `Swap 已用 ${used}`
})
const diskPercentage = computed(() => getDiskPercentage(props.node))
const diskStatus = computed(() => getStatus(diskPercentage.value))

const pingRoot = useTemplateRef<ComponentPublicInstance>('pingRoot')
const pingVisible = ref(false)
const { isSupported } = useIntersectionObserver(
  pingRoot,
  (entries) => {
    pingVisible.value = entries.at(-1)?.isIntersecting ?? false
  },
  { rootMargin: '200px 0px' },
)
const { carrierDisplays, isTransit } = useNodeCarrierPingSource(
  () => props.node,
  () => props.pingEnabled && (!isSupported.value || pingVisible.value),
)
const { serviceDisplays } = useNodeServicePing(
  () => props.node.uuid,
  () => props.pingEnabled && (!isSupported.value || pingVisible.value),
)

// 三网（或中转）| 服务 切换：仅当本节点有服务目标任务时出现；默认三网/中转，每张卡片独立，高度不变。
type PingView = 'carrier' | 'service'
const pingView = ref<PingView>('carrier')
const hasServicePing = computed(() => serviceDisplays.value.length > 0)
const activePingView = computed<PingView>(() => pingView.value === 'service' && hasServicePing.value ? 'service' : 'carrier')
const isZh = computed(() => appStore.lang === 'zh-CN')
const carrierViewLabel = computed(() => isTransit.value ? (isZh.value ? '中转' : 'Transit') : (isZh.value ? '三网' : '3-Carrier'))
const pingModeLabel = computed(() => activePingView.value === 'service'
  ? (isZh.value ? '服务' : 'Services')
  : isTransit.value ? (isZh.value ? '中转估算' : 'Transit estimate') : '三网')

interface PingRow {
  kind: PingView
  key: string
  label: string
  dotClass: string
  latencyDisplay: string
  lossDisplay: string
  latencyBars: Array<{ key: string, className: string, tooltip: string }>
  lossBars: Array<{ key: string, className: string, tooltip: string }>
  latencyTooltip: string
  lossTooltip: string
}
// Carrier dots breathe like the route row when that carrier has real samples; with no Ping
// task / records (empty placeholder bars) they turn gray and stay still.
const PING_DOT_DELAY: Record<string, string> = { unicom: '0s', telecom: '0.8s', mobile: '1.6s' }
const animatePingDots = computed(() => !appStore.disablePageAnimation && !props.reduceMotion)
function pingRowActive(row: PingRow): boolean {
  return row.latencyBars.some(bar => !bar.className.startsWith('bg-muted-foreground'))
}
const pingRows = computed<PingRow[]>(() => activePingView.value === 'service'
  ? serviceDisplays.value.map(service => ({ ...service, kind: 'service', key: service.task, dotClass: '' }))
  : carrierDisplays.value.map(carrier => ({ ...carrier, kind: 'carrier' })))

const { used: trafficUsed, percentage, remaining: trafficRemaining, label: trafficLabel, directionUp: trafficUp, directionDown: trafficDown, directionBasis, directionLabel, detail: trafficDetail, available: trafficReady, basis: trafficBasis } = useNodeTraffic(() => props.node)
const trafficUsedPercentage = computed(() => percentage.value ?? 0)
const trafficPercentageText = computed(() => !trafficReady.value ? '—' : hasTrafficLimit(props.node) ? `${trafficUsedPercentage.value.toFixed(1)}%` : '∞')
const trafficTooltip = computed(() => trafficBasis.value === 'machine-cumulative' ? '未设置流量周期；比例仅为累计参考，不是周期配额，不计算周期剩余额度' : !trafficReady.value ? `${trafficDetail.value}；上下行另示机器累计（非本周期），未估算剩余额度` : trafficRemaining.value === null ? '本周期用量；未设置流量上限' : `本周期剩余 ${formatBytes(trafficRemaining.value)}`)

const nodeMessage = computed(() => props.node.message?.trim() ?? '')
const nodeMessageTooltip = computed(() => {
  const message = nodeMessage.value
  if (!message)
    return ''
  const updatedAt = props.node.status_updated_at ? `\n更新时间：${formatDateTime(props.node.status_updated_at)}` : ''
  return `${message}${updatedAt}`
})

// 流量状态颜色
const trafficStatus = computed(() => {
  if (!hasTrafficLimit(props.node))
    return 'success'

  if (trafficUsedPercentage.value >= 95)
    return 'error'
  if (trafficUsedPercentage.value >= 80)
    return 'warning'
  if (trafficUsedPercentage.value >= 60)
    return 'info'
  return 'success'
})

const trafficPercentageClass = computed(() => {
  if (!hasTrafficLimit(props.node))
    return 'text-muted-foreground'

  if (trafficUsedPercentage.value >= 95)
    return 'text-destructive'
  if (trafficUsedPercentage.value >= 80)
    return 'text-warning'
  if (trafficUsedPercentage.value >= 60)
    return 'text-warning'
  return 'text-success'
})

// 是否显示金额：未登录且开启「未登录隐藏价格」时不显示价格 / 剩余价值，
// 但在线天数、剩余天数等非金额信息仍然展示
const showPrice = computed(() => appStore.privateFeaturesAllowed || !appStore.hidePriceWhenLoggedOut)

const uptimeDaysText = computed(() => {
  const days = getUptimeDays(props.node.uptime)
  return appStore.lang === 'zh-CN' ? `在线 ${days} 天` : `${days} days online`
})

const priceText = computed(() => {
  const node = props.node
  if (node.price === 0 || !showPrice.value)
    return ''
  return formatPriceWithCycle(node.price, node.billing_cycle, node.currency, appStore.lang)
})

// 第三列：剩余天数（始终） + 剩余价值（仅在允许显示金额时），带图标与相邻列对齐
const remainingInfoTags = computed<RemainingInfoTag[]>(() => {
  const node = props.node
  if (node.price === 0)
    return []
  const lang = appStore.lang
  const days = getDaysUntilExpired(node.expired_at)
  const status = getExpireStatus(node.expired_at)
  const items: RemainingInfoTag[] = []
  const expiryClass = status === 'expired' || status === 'critical'
    ? 'text-destructive'
    : status === 'warning' ? 'text-warning' : 'text-muted-foreground'

  if (status === 'unknown') {
    items.push({ icon: 'tabler:calendar-stats', text: '-', className: expiryClass })
  }
  else if (status === 'expired') {
    items.push({ icon: 'tabler:calendar-stats', text: lang === 'zh-CN' ? '已过期' : 'Expired', className: expiryClass })
  }
  else if (status === 'long_term') {
    items.push({ icon: 'tabler:calendar-stats', text: lang === 'zh-CN' ? '长期' : 'Long-term', className: expiryClass })
  }
  else if (lang === 'zh-CN') {
    items.push({ icon: 'tabler:calendar-stats', prefix: '剩余', value: String(days), unit: '天', className: expiryClass })
  }
  else {
    items.push({ icon: 'tabler:calendar-stats', prefix: 'left', value: String(days), unit: 'days', className: expiryClass })
  }

  if (showPrice.value) {
    const text = isFreePrice(node.price)
      ? lang === 'zh-CN' ? '无' : 'N/A'
      : formatCurrencyValue(getRemainingValue(node.price, node.billing_cycle, node.expired_at), node.currency)
    items.push({ icon: 'tabler:coins', text })
  }
  return items
})

function getRegionAltText(region: string): string {
  return getRegionDisplayName(region) || getRegionCode(region)
}

function hasRegion(region: string | null | undefined): boolean {
  return Boolean(region?.trim())
}
</script>

<template>
  <CardX
    ref="pingRoot"
    hoverable
    :size="nodeCardXSize"
    :content-class="nodeCardContentPaddingClass"
    class="node-card h-full w-full cursor-pointer border-none shadow-[0_0_0_3px] shadow-transparent transition-all duration-200 rounded-xl"
    :class="[!props.node.online && '!shadow-destructive/30']"
    role="button"
    tabindex="0"
    :aria-label="`查看节点 ${props.node.name} 详情`"
    @click="emit('click')"
    @keydown="handleKeyboardOpen"
  >
    <!-- 头部：在线点 + 名称 -->
    <template #header>
      <div class="flex items-center gap-2 min-w-0">
        <div class="relative size-2.5 shrink-0">
          <span
            class="size-2.5 rounded-full block"
            :class="props.node.online ? 'bg-success' : 'bg-destructive'"
          />
          <span
            v-if="!props.reduceMotion"
            class="animate-ping absolute inset-0 rounded-full opacity-60"
            :class="props.node.online ? 'bg-success' : 'bg-destructive'"
          />
        </div>
        <!-- Favorites moved to the detail page / list view; the name truncates before any IP pill. -->
        <span class="min-w-12 truncate text-sm font-bold">{{ props.node.name }}</span>
        <span v-if="ipProfile.score !== null || ipProfile.type || ipProfile.network" data-node-ip-profile class="flex shrink-0 items-center gap-1">
          <span
            v-if="ipProfile.score !== null && ipProfile.scoreLevel"
            data-node-ip-score
            class="tone-pill inline-flex h-[18px] shrink-0 items-center rounded-md border px-1.5 text-[10px] leading-none tabular-nums"
            :style="{ '--tone': ipScoreTone(ipProfile.score) }"
            :title="ipProfile.scoreSource === 'manual' ? `IP 质量 ${ipProfile.score} / 100（节点标签）` : `IP 质量 ${ipProfile.score} / 100\n${ipAutoDetail}`"
          ><span class="leading-none"><span class="font-normal tracking-wide opacity-70">IP</span>&#8201;<span class="font-semibold">{{ ipProfile.score }}</span></span></span>
          <span
            v-if="ipProfile.type"
            data-node-ip-type
            class="tone-pill inline-flex h-[18px] shrink-0 items-center rounded-md border px-1.5 text-[10px] font-medium leading-none"
            :style="{ '--tone': ipTypeTone(ipProfile.type) }"
            :title="ipProfile.typeSource === 'manual' ? `IP 类型：${ipProfile.type}（节点标签）` : `IP 类型：${ipProfile.type}（国家码与注册地比对）\n${ipAutoDetail}`"
          >{{ ipProfile.type }}</span>
          <span
            v-if="ipProfile.network"
            data-node-ip-network
            class="tone-pill inline-flex h-[18px] shrink-0 items-center rounded-md border px-1.5 text-[10px] font-medium leading-none"
            :style="{ '--tone': ipTypeTone(ipProfile.network) }"
            :title="`网络类型：${ipProfile.network}（Net.Coffee 自动）\n${ipAutoDetail}`"
          >{{ ipProfile.network }}</span>
        </span>
        <DataTooltip
          v-if="nodeMessage"
          :content="nodeMessageTooltip"
          placement="top"
          as="span"
          class="inline-flex shrink-0 text-amber-500"
          content-class="w-56 whitespace-pre-line leading-snug text-left"
        >
          <Icon icon="tabler:alert-triangle-filled" width="14" height="14" aria-label="节点消息" />
        </DataTooltip>
      </div>
    </template>

    <!-- 头部右侧：OS + 国旗 -->
    <template #header-extra>
      <div class="flex gap-1.5 items-center shrink-0">
        <img :src="getOSImage(props.node.os)" :alt="getOSName(props.node.os)" class="size-4">
        <img
          v-if="hasRegion(props.node.region)"
          :src="`/images/flags/${getRegionCode(props.node.region)}.svg`"
          :alt="getRegionAltText(props.node.region)"
          class="size-5 shrink-0"
        >
      </div>
    </template>

    <template #default>
      <div class="relative flex flex-1 flex-col" :class="nodeCardContentClass">
        <!-- 在线天数固定展示，价格独立展示，避免不同主机卡片高度不一致 -->
        <div data-node-header-meta class="relative z-20 -mt-1 flex min-w-0 items-start justify-between gap-2">
          <div class="flex min-w-0 max-w-[60%] flex-wrap items-center gap-1.5">
            <span class="shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-slate-500/10 text-muted-foreground leading-tight">
              {{ uptimeDaysText }}
            </span>
            <span
              v-if="priceText"
              class="min-w-0 truncate text-[11px] px-2 py-0.5 rounded-full bg-slate-500/10 text-muted-foreground leading-tight"
            >
              {{ priceText }}
            </span>
          </div>
          <NodeHeaderTags :tags="props.node.tags" :visible="appStore.customTagsVisible" />
        </div>

        <!-- 四项进度条 -->
        <div v-if="isMiniNodeCard" class="grid grid-cols-[3fr_2fr] gap-x-4 gap-y-2">
          <div class="grid grid-cols-2 gap-x-3 gap-y-1">
            <div class="flex flex-col gap-1">
              <div class="flex justify-between text-xs">
                <span class="inline-flex items-center text-sky-500" role="img" title="CPU" aria-label="CPU">
                  <Icon :icon="NODE_METRIC_ICONS.cpu" data-node-metric-icon="cpu" width="12" height="12" aria-hidden="true" />
                </span>
                <span class="tabular-nums font-medium">{{ (props.node.cpu ?? 0).toFixed(1) }}%</span>
              </div>
              <ProgressThin :percentage="props.node.cpu ?? 0" :status="cpuStatus" :height="4" />
            </div>

            <div class="flex flex-col gap-1" :title="swapTooltip">
              <div class="flex justify-between text-xs">
                <span class="inline-flex items-center text-emerald-500" role="img" title="内存" aria-label="内存">
                  <Icon :icon="NODE_METRIC_ICONS.memory" data-node-metric-icon="memory" width="12" height="12" aria-hidden="true" />
                </span>
                <span class="tabular-nums font-medium">{{ memPercentage.toFixed(1) }}%</span>
              </div>
              <ProgressThin :percentage="memPercentage" :status="memStatus" :height="4" />
            </div>

            <div class="col-span-2 text-[11px] text-muted-foreground truncate">
              {{ formatBytes(props.node.ram ?? 0) }} / {{ formatBytes(props.node.mem_total ?? 0) }}
            </div>
          </div>

          <div class="flex flex-col gap-1">
            <div class="flex justify-between text-xs">
              <span class="inline-flex min-w-0 items-center gap-1 text-muted-foreground">
                <Icon :icon="NODE_METRIC_ICONS.traffic" data-node-metric-icon="traffic" width="12" height="12" class="shrink-0 text-violet-500" aria-hidden="true" />
                <span class="truncate" :title="trafficTooltip">{{ trafficLabel }}</span>
              </span>
              <span class="tabular-nums font-medium" :class="trafficPercentageClass">
                {{ trafficPercentageText }}
              </span>
            </div>
            <ProgressThin v-if="hasTrafficLimit(props.node)" :percentage="trafficUsedPercentage" :status="trafficStatus" :height="4" :class="!trafficReady && 'opacity-30'" :aria-hidden="!trafficReady || undefined" />
            <div class="text-[11px] truncate" data-machine-traffic :data-traffic-basis="trafficBasis" :data-traffic-used="trafficUsed" :data-traffic-percentage="percentage" :data-traffic-remaining="trafficRemaining" :title="trafficTooltip" :class="trafficUsedPercentage >= 95 ? 'text-destructive' : 'text-muted-foreground'">
              {{ trafficUsed === null ? trafficLabel : formatBytes(trafficUsed) }}
              <template v-if="hasTrafficLimit(props.node)">
                / {{ formatBytes(props.node.traffic_limit) }}
              </template>
              <template v-else>
                / ∞
              </template>
            </div>
          </div>
        </div>

        <div v-else class="grid grid-cols-2 gap-x-4 gap-y-2.5">
          <!-- CPU -->
          <div class="flex flex-col gap-1">
            <div class="flex justify-between text-xs">
              <span class="inline-flex min-w-0 items-center gap-1 text-muted-foreground">
                <Icon :icon="NODE_METRIC_ICONS.cpu" data-node-metric-icon="cpu" width="13" height="13" class="shrink-0 text-sky-500" aria-hidden="true" />
                <span class="truncate">CPU</span>
              </span>
              <span class="tabular-nums font-medium">{{ (props.node.cpu ?? 0).toFixed(1) }}%</span>
            </div>
            <ProgressThin :percentage="props.node.cpu ?? 0" :status="cpuStatus" :height="4" />
            <div class="text-[11px] text-muted-foreground truncate">
              {{ (props.node.load ?? 0).toFixed(2) }}, {{ (props.node.load5 ?? 0).toFixed(2) }}, {{ (props.node.load15 ?? 0).toFixed(2) }}
            </div>
          </div>

          <!-- 内存 -->
          <div class="flex flex-col gap-1" :title="swapTooltip">
            <div class="flex justify-between text-xs">
              <span class="inline-flex min-w-0 items-center gap-1 text-muted-foreground">
                <Icon :icon="NODE_METRIC_ICONS.memory" data-node-metric-icon="memory" width="13" height="13" class="shrink-0 text-emerald-500" aria-hidden="true" />
                <span class="truncate">内存</span>
              </span>
              <span class="tabular-nums font-medium">{{ memPercentage.toFixed(1) }}%</span>
            </div>
            <ProgressThin :percentage="memPercentage" :status="memStatus" :height="4" />
            <div class="text-[11px] text-muted-foreground truncate">
              {{ formatBytes(props.node.ram ?? 0) }} / {{ formatBytes(props.node.mem_total ?? 0) }}
            </div>
          </div>

          <!-- 硬盘 -->
          <div class="flex flex-col gap-1">
            <div class="flex justify-between text-xs">
              <span class="inline-flex min-w-0 items-center gap-1 text-muted-foreground">
                <Icon :icon="NODE_METRIC_ICONS.disk" data-node-metric-icon="disk" width="13" height="13" class="shrink-0 text-orange-500" aria-hidden="true" />
                <span class="truncate">硬盘</span>
              </span>
              <span class="tabular-nums font-medium">{{ diskPercentage.toFixed(1) }}%</span>
            </div>
            <ProgressThin :percentage="diskPercentage" :status="diskStatus" :height="4" />
            <div class="text-[11px] text-muted-foreground truncate">
              {{ formatBytes(props.node.disk ?? 0) }} / {{ formatBytes(props.node.disk_total ?? 0) }}
            </div>
          </div>

          <!-- 流量（分级颜色） -->
          <div class="flex flex-col gap-1">
            <div class="flex justify-between text-xs">
              <span class="inline-flex min-w-0 items-center gap-1 text-muted-foreground">
                <Icon :icon="NODE_METRIC_ICONS.traffic" data-node-metric-icon="traffic" width="13" height="13" class="shrink-0 text-violet-500" aria-hidden="true" />
                <span class="truncate" :title="trafficTooltip">{{ trafficLabel }}</span>
              </span>
              <span class="tabular-nums font-medium" :class="trafficPercentageClass">
                {{ trafficPercentageText }}
              </span>
            </div>
            <ProgressThin v-if="hasTrafficLimit(props.node)" :percentage="trafficUsedPercentage" :status="trafficStatus" :height="4" :class="!trafficReady && 'opacity-30'" :aria-hidden="!trafficReady || undefined" />
            <div class="text-[11px] truncate" data-machine-traffic :data-traffic-basis="trafficBasis" :data-traffic-used="trafficUsed" :data-traffic-percentage="percentage" :data-traffic-remaining="trafficRemaining" :title="trafficTooltip" :class="trafficUsedPercentage >= 95 ? 'text-destructive' : 'text-muted-foreground'">
              {{ trafficUsed === null ? trafficLabel : formatBytes(trafficUsed) }}
              <template v-if="hasTrafficLimit(props.node)">
                / {{ formatBytes(props.node.traffic_limit) }}
              </template>
              <template v-else>
                / ∞
              </template>
            </div>
          </div>
        </div>

        <!-- 网络合并条 + 回程整行：同一底面，回程在下方以细线分隔，开启「显示回程线路」时固定占位保持卡片等高 -->
        <div data-node-network-block class="flex flex-col rounded-lg bg-slate-500/5">
          <!-- 三列：网速 / 总流量 / 剩余天数+价格或负载 -->
          <div data-node-metric-strip class="grid grid-cols-3 divide-x divide-slate-500/15" :class="nodeCardSectionClass">
            <!-- 实时网速 -->
            <div class="flex min-w-0 flex-col gap-0.5 overflow-hidden" :class="nodeCardMetricBoxClass">
              <div class="text-[11px] text-success flex items-center gap-1">
                <Icon icon="tabler:chevron-up" width="11" height="11" />
                <span class="truncate min-w-0 overflow-hidden">{{ formatBytesPerSecond(props.node.net_out ?? 0) }}</span>
              </div>
              <div class="text-[11px] text-blue-600 flex items-center gap-1">
                <Icon icon="tabler:chevron-down" width="11" height="11" />
                <span class="truncate min-w-0 overflow-hidden">{{ formatBytesPerSecond(props.node.net_in ?? 0) }}</span>
              </div>
            </div>

            <!-- 总流量 -->
            <div class="flex min-w-0 flex-col gap-0.5 overflow-hidden" :class="nodeCardMetricBoxClass">
              <div class="text-[11px] text-muted-foreground flex items-center gap-1" data-machine-direction="up" :data-direction-basis="directionBasis" :title="`${directionLabel} · 上传；原生机器计数器可能在重启时归零`" :aria-label="`${directionLabel}上传`">
                <Icon icon="tabler:upload" width="11" height="11" />
                <span class="truncate min-w-0 overflow-hidden">{{ trafficUp === null ? '—' : formatBytes(trafficUp ?? 0) }}</span>
              </div>
              <div class="text-[11px] text-muted-foreground flex items-center gap-1" data-machine-direction="down" :data-direction-basis="directionBasis" :title="`${directionLabel} · 下载；原生机器计数器可能在重启时归零`" :aria-label="`${directionLabel}下载`">
                <Icon icon="tabler:download" width="11" height="11" />
                <span class="truncate min-w-0 overflow-hidden">{{ trafficDown === null ? '—' : formatBytes(trafficDown ?? 0) }}</span>
              </div>
            </div>

            <!-- 第三列：有价格显示剩余天数+价格，否则显示负载 -->
            <div class="flex min-w-0 flex-col gap-0.5 overflow-hidden" :class="nodeCardMetricBoxClass">
              <template v-if="remainingInfoTags.length">
                <div
                  v-for="(item, i) in remainingInfoTags" :key="i"
                  class="text-[11px] flex items-center gap-0.5"
                  :class="item.className ?? 'text-muted-foreground'"
                >
                  <Icon :icon="item.icon" width="11" height="11" class="shrink-0" />
                  <span v-if="item.text" class="truncate min-w-0 overflow-hidden">{{ item.text }}</span>
                  <template v-else>
                    <span v-if="item.prefix" class="shrink-0">{{ item.prefix }}</span>
                    <span v-if="item.value" class="shrink-0 tabular-nums">{{ item.value }}</span>
                    <span v-if="item.unit" class="shrink-0">{{ item.unit }}</span>
                  </template>
                </div>
              </template>
              <template v-else>
                <div class="text-[11px] text-muted-foreground truncate">
                  {{ (props.node.load ?? 0).toFixed(2) }}
                </div>
                <div class="text-[11px] text-muted-foreground truncate">
                  {{ (props.node.load5 ?? 0).toFixed(2) }} / {{ (props.node.load15 ?? 0).toFixed(2) }}
                </div>
              </template>
            </div>
          </div>

          <NodeReturnRoutes v-if="routePanelVisible" variant="row" :uuid="props.node.uuid" class="border-t border-slate-500/15" :class="nodeCardRouteRowClass" />
        </div>

        <!-- 延迟 + 丢包：三网（中转节点为中转估算）| 服务 可切换；底部始终是色条样式，高度不变 -->
        <div data-node-ping-panel :data-ping-view="activePingView" class="mt-auto flex flex-col rounded-lg bg-slate-500/5" :class="!props.node.online && 'blur-xs opacity-50'">
          <div class="grid grid-cols-2 divide-x divide-slate-500/15 text-[11px] leading-none">
            <div class="flex min-w-0 items-center justify-between gap-1" :class="nodeCardPingHeaderClass">
              <span class="shrink-0 text-muted-foreground">延迟</span>
              <span
                v-if="hasServicePing" data-ping-view-switch role="tablist" :aria-label="`${props.node.name} 延迟视图`"
                class="inline-flex h-[18px] shrink-0 items-center rounded-full bg-slate-500/10 p-px text-[10px]"
              >
                <button
                  v-for="view in (['carrier', 'service'] as const)" :key="view"
                  type="button" role="tab" :data-ping-view-option="view" :aria-selected="activePingView === view"
                  class="inline-flex h-4 items-center rounded-full px-1.5 leading-none transition-colors"
                  :class="activePingView === view ? 'bg-background/80 font-medium text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
                  @click.stop="pingView = view" @keydown.stop
                >
                  {{ view === 'carrier' ? carrierViewLabel : (isZh ? '服务' : 'Services') }}
                </button>
              </span>
              <span v-else class="inline-flex h-[18px] items-center text-[10px] text-muted-foreground/70">{{ pingModeLabel }}</span>
            </div>
            <div class="flex min-w-0 items-center justify-between gap-1" :class="nodeCardPingHeaderClass">
              <span class="text-muted-foreground">丢包</span>
              <span class="inline-flex h-[18px] items-center text-[10px] text-muted-foreground/70">{{ pingModeLabel }}</span>
            </div>
          </div>

          <div class="grid grid-cols-2 divide-x divide-slate-500/15">
            <button
              type="button"
              data-node-ping-bars="latency"
              class="group/panel relative grid min-w-0 grid-rows-3 gap-1 text-left"
              :class="nodeCardCarrierPingPanelClass"
              :aria-label="`${props.node.name} ${activePingView === 'service' ? '服务' : '三网'}延迟监测`"
              @click.stop="emit('pingClick')"
            >
              <div
                v-for="row in pingRows"
                :key="`${row.kind}-${row.key}-latency`"
                :data-carrier-ping="row.kind === 'carrier' ? `${row.key}-latency` : undefined"
                :data-service-ping="row.kind === 'service' ? `${row.key}-latency` : undefined"
                class="flex min-h-0 min-w-0 flex-col gap-[2px]"
                :title="row.latencyTooltip"
              >
                <div class="flex min-w-0 items-center justify-between gap-1 text-[10px] leading-none">
                  <span class="flex min-w-0 items-center gap-1 text-muted-foreground">
                    <span
                      v-if="row.dotClass"
                      data-ping-carrier-dot :data-active="pingRowActive(row) || undefined"
                      class="relative size-1.5 shrink-0 rounded-full"
                      :class="pingRowActive(row) ? [row.dotClass, animatePingDots && 'route-dot-live'] : 'bg-muted-foreground/40'"
                      :style="{ '--route-dot-delay': PING_DOT_DELAY[row.key] ?? '0s', 'top': `${appStore.pingDotOffset ?? 0.5}px` }"
                    />
                    <span class="truncate">{{ row.label }}</span>
                  </span>
                  <span class="shrink-0 tabular-nums font-medium">{{ row.latencyDisplay }}</span>
                </div>
                <div
                  class="grid h-1.5 min-w-0 items-end gap-[1px] opacity-80 group-hover/panel:opacity-100"
                  :style="{ gridTemplateColumns: `repeat(${Math.max(row.latencyBars.length, 1)}, minmax(0, 1fr))` }"
                >
                  <DataTooltip
                    v-for="bar in row.latencyBars" :key="bar.key"
                    placement="top" :content="bar.tooltip" class="h-full w-full"
                  >
                    <span
                      class="block h-full w-full rounded-[1px] transition-transform duration-150 group-hover/data-tooltip:scale-y-160 group-hover/panel:opacity-60 group-hover/data-tooltip:!opacity-100"
                      :class="bar.className"
                    />
                  </DataTooltip>
                </div>
              </div>
            </button>

            <button
              type="button"
              data-node-ping-bars="loss"
              class="group/panel relative grid min-w-0 grid-rows-3 gap-1 text-left"
              :class="nodeCardCarrierPingPanelClass"
              :aria-label="`${props.node.name} ${activePingView === 'service' ? '服务' : '三网'}丢包监测`"
              @click.stop="emit('pingClick')"
            >
              <div
                v-for="row in pingRows"
                :key="`${row.kind}-${row.key}-loss`"
                :data-carrier-ping="row.kind === 'carrier' ? `${row.key}-loss` : undefined"
                :data-service-ping="row.kind === 'service' ? `${row.key}-loss` : undefined"
                class="flex min-h-0 min-w-0 flex-col gap-[2px]"
                :title="row.lossTooltip"
              >
                <div class="flex min-w-0 items-center justify-end gap-1 text-[10px] leading-none">
                  <span class="sr-only">{{ row.label }}</span>
                  <span class="shrink-0 tabular-nums font-medium">{{ row.lossDisplay }}</span>
                </div>
                <div
                  class="grid h-1.5 min-w-0 items-end gap-[1px] opacity-80 group-hover/panel:opacity-100"
                  :style="{ gridTemplateColumns: `repeat(${Math.max(row.lossBars.length, 1)}, minmax(0, 1fr))` }"
                >
                  <DataTooltip
                    v-for="bar in row.lossBars" :key="bar.key"
                    placement="top" :content="bar.tooltip" class="h-full w-full"
                  >
                    <span
                      class="block h-full w-full rounded-[1px] transition-transform duration-150 group-hover/data-tooltip:scale-y-160 group-hover/panel:opacity-60 group-hover/data-tooltip:!opacity-100"
                      :class="bar.className"
                    />
                  </DataTooltip>
                </div>
              </div>
            </button>
          </div>
        </div>

        <!-- 离线遮罩 -->
        <div
          v-if="!props.node.online"
          class="absolute inset-0 flex flex-col items-center justify-center z-10 rounded-xl bg-white/20 dark:bg-black/20 backdrop-blur-[2px]"
        >
          <div class="text-sm font-semibold text-destructive">
            离线
          </div>
          <div class="text-[11px] text-muted-foreground mt-1">
            {{ offlineTime }}
          </div>
        </div>
      </div>
    </template>
  </CardX>
</template>

<style scoped>
.node-card {
  position: relative;
  overflow: hidden;
}
</style>
