import type { MaybeRefOrGetter } from 'vue'
import type { NodeData } from '@/stores/nodes'
import type { TrafficCycleSnapshot } from '@/utils/trafficCycle'
import { computed, onScopeDispose, shallowRef, toValue, watch } from 'vue'
import { subscribeTrafficCycle } from '@/services/trafficCycle.service'
import { useAppStore } from '@/stores/app'
import { trafficAccounting } from '@/utils/trafficAccounting'

export function useNodeTraffic(node: MaybeRefOrGetter<NodeData | undefined>) {
  const app = useAppStore()
  const snapshot = shallowRef<TrafficCycleSnapshot | null>(null)
  let release: (() => void) | undefined
  const uuid = computed(() => toValue(node)?.uuid)
  const resetDay = computed(() => app.trafficCycleConfig.document.nodes[uuid.value ?? '']?.resetDay)
  const configError = computed(() => app.trafficCycleConfig.error)
  watch([uuid, resetDay, configError, () => app.privateFeaturesAllowed], ([uuid, day, error]) => {
    release?.()
    snapshot.value = null
    if (uuid && day && !error) {
      const subscription = subscribeTrafficCycle(uuid, day)
      release = subscription.release
      snapshot.value = subscription.snapshot.value
      const stop = watch(subscription.snapshot, value => snapshot.value = value)
      release = () => {
        stop()
        subscription.release()
      }
    }
    else {
      release = undefined
    }
  }, { immediate: true })
  onScopeDispose(() => release?.())
  const accounting = computed(() => trafficAccounting(toValue(node), resetDay.value, snapshot.value, configError.value))
  return {
    resetDay,

    snapshot,
    detail: computed(() => configError.value ?? snapshot.value?.reason ?? '未设置独立计费周期'),
    machineUp: computed(() => accounting.value.machineUp),
    machineDown: computed(() => accounting.value.machineDown),
    directionUp: computed(() => accounting.value.directionUp),
    directionDown: computed(() => accounting.value.directionDown),
    directionBasis: computed(() => accounting.value.directionBasis),
    directionLabel: computed(() => accounting.value.directionLabel),
    configured: computed(() => accounting.value.configured),
    ready: computed(() => accounting.value.ready),
    available: computed(() => accounting.value.available),
    basis: computed(() => accounting.value.basis),
    up: computed(() => accounting.value.up),
    down: computed(() => accounting.value.down),
    used: computed(() => accounting.value.used),
    percentage: computed(() => accounting.value.percentage),
    remaining: computed(() => accounting.value.remaining),
    label: computed(() => accounting.value.label),
  }
}
