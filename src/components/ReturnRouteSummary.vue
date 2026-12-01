<script setup lang="ts">
import type { ReturnRouteDisplay } from '@/utils/returnRoutes'
import { Icon } from '@iconify/vue'
import { computed } from 'vue'
import { useAppStore } from '@/stores/app'
import { RETURN_CARRIER_NAMES } from '@/utils/returnRouteClassification'
import { premiumRoute } from '@/utils/returnRouteDisplay'

// Presentation only: show the full label, never abbreviate, clamp or ellipsize.
// Exact premium names (CN2GIA / 9929 / CMIN2 …) get a small crown; the label is unchanged.
const props = defineProps<{ entries: ReturnRouteDisplay[] }>()
const ordered = computed(() => (['unicom', 'telecom', 'mobile'] as const).flatMap(carrier => props.entries.filter(entry => entry.carrier === carrier)))
const markers = { unicom: 'bg-red-500/80', telecom: 'bg-blue-500/80', mobile: 'bg-green-500/80' }
const columns = { unicom: 1, telecom: 2, mobile: 3 }
// Staggered so the three dots breathe in a gentle wave rather than in lockstep.
const delays = { unicom: '0s', telecom: '0.8s', mobile: '1.6s' }
const app = useAppStore()
const animate = computed(() => !app.disablePageAnimation)
</script>

<template>
  <span data-route-summary class="grid w-full min-w-0 grid-cols-3 gap-0 text-[11px] leading-4 text-muted-foreground tabular-nums @max-[240px]/route:text-[10px]">
    <span
      v-for="entry in ordered" :key="entry.carrier"
      :data-return-carrier="entry.carrier" :data-route-status="entry.status"
      :data-route-premium="premiumRoute(entry) || undefined"
      :aria-label="`${RETURN_CARRIER_NAMES[entry.carrier]}线路 ${entry.label}${premiumRoute(entry) ? '（Premium）' : ''}`"
      :title="`${entry.label}${premiumRoute(entry) ? ' · Premium 线路名' : ''} · ${entry.tq ? `${entry.detail} · ${entry.at}` : entry.source === 'manual' ? '管理员手动标注' : '管理员可见的当前观测'}，非商业线路认证`"
      :style="{ 'gridColumn': columns[entry.carrier], '--route-dot-delay': delays[entry.carrier] }"
      class="flex min-w-0 items-start justify-center text-center text-foreground/75"
    >
      <span data-route-group class="inline-flex min-w-0 max-w-full items-center gap-[3px]">
        <span aria-hidden="true" data-carrier-marker class="relative inline-block size-[5px] shrink-0 rounded-full" :class="[markers[entry.carrier], animate && 'route-dot-live']" :style="{ top: `${app.routeDotOffset ?? 0.5}px` }" />
        <span data-route-label class="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]" :class="premiumRoute(entry) && 'font-medium text-foreground/90'">{{ entry.label }}</span>
        <span v-if="premiumRoute(entry)" data-route-crown class="inline-flex shrink-0 text-amber-500/90" :class="animate && 'route-crown-live'" aria-hidden="true">
          <Icon icon="mdi:crown" width="11" height="11" class="relative" />
        </span>
      </span>
    </span>
  </span>
</template>
