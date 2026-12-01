import type { MaybeRefOrGetter } from 'vue'
import type { PublicIpProfile } from '@/utils/routeProbePublic'
import { computed, onScopeDispose, toValue, watch } from 'vue'
import { probeSnapshot, publicProbe, subscribePublicProbe, subscribeRouteProbe } from '@/services/routeProbe.service'
import { useAppStore } from '@/stores/app'

/**
 * Automatic IP score/type for a node: the administrator snapshot when logged in (plugin ≥0.4.3),
 * otherwise the public summary (closed in 0.4.1+, so visitors rely on node tags).
 */
export function useNodePublicIpProfile(uuid: MaybeRefOrGetter<string>) {
  const app = useAppStore()
  const enabled = computed(() => app.returnRouteCompanionEnabled)
  const admin = computed(() => enabled.value && app.privateFeaturesAllowed)
  let releasePublic: (() => void) | undefined
  let releaseAdmin: (() => void) | undefined
  watch(enabled, (on) => {
    releasePublic?.()
    releasePublic = on ? subscribePublicProbe() : undefined
  }, { immediate: true })
  watch(admin, (on) => {
    releaseAdmin?.()
    releaseAdmin = on ? subscribeRouteProbe() : undefined
  }, { immediate: true })
  onScopeDispose(() => {
    releasePublic?.()
    releaseAdmin?.()
  })
  return computed<PublicIpProfile | null>(() => {
    if (!enabled.value)
      return null
    const id = toValue(uuid)
    return (admin.value ? probeSnapshot.value.nodes[id]?.ip : null) ?? publicProbe.value.nodes[id]?.ip ?? null
  })
}
