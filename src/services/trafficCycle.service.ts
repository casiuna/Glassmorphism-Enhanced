import type { ShallowRef } from 'vue'
import type { TrafficCycleSnapshot } from '@/utils/trafficCycle'
import { shallowRef } from 'vue'
import { getAuthSession } from '@/services/auth.service'
import { requestManager } from '@/services/request.service'
import { isNodeUUID, readTrafficCounter, trafficPeriod, trafficSnapshot, validResetDay } from '@/utils/trafficCycle'

interface Entry { uuid: string, day: number, admin: boolean, value: ShallowRef<TrafficCycleSnapshot>, refs: number }
const entries = new Map<string, Entry>()
let timer: ReturnType<typeof setInterval> | undefined
let lastRefresh = 0
let pending: { admin: boolean, done: Promise<void> } | undefined
const ROOT = '/api/enhanced-traffic-cycle/v1'

/** One small snapshot request for all visible counters, independent of node count. */
export function refreshTrafficCycles(force = false): Promise<void> {
  const admin = getAuthSession().authenticated
  if (pending) {
    const current = pending
    // A snapshot begun for the prior auth state must not be applied to newly
    // subscribed cards. Fetch their view as soon as the prior request settles.
    return force || current.admin !== admin ? current.done.then(() => refreshTrafficCycles(force)) : current.done
  }
  lastRefresh = Date.now()
  const done = (async () => {
    try {
      const data = await requestManager.run(`traffic-counter:${admin ? 'admin' : 'public'}`, async (signal) => {
        const response = await fetch(`${ROOT}/${force && admin ? 'sync' : 'snapshot'}`, {
          method: force && admin ? 'POST' : 'GET',
          credentials: 'same-origin',
          headers: { 'X-Enhanced-Traffic': '1' },
          signal,
        })
        if (!response.ok)
          throw new Error('周期统计未连接；请启用 Enhanced Traffic Cycle 插件')
        const text = await response.text()
        if (text.length > 4194304)
          throw new Error('周期统计响应过大')
        return JSON.parse(text) as unknown
      }, { retryAttempts: 0, timeout: 10000 })
      for (const entry of entries.values()) {
        if (entry.admin === admin && getAuthSession().authenticated === admin)
          entry.value.value = readTrafficCounter(data, entry.uuid, entry.day)
      }
    }
    catch {
      for (const entry of entries.values()) {
        if (entry.admin === admin && getAuthSession().authenticated === admin)
          entry.value.value = trafficSnapshot('error', trafficPeriod(entry.day), Date.now(), '周期统计未连接；请启用 Enhanced Traffic Cycle 插件')
      }
    }
  })().finally(() => { pending = undefined })
  pending = { admin, done }
  return done
}

export function subscribeTrafficCycle(uuid: string, resetDay: number): { snapshot: ShallowRef<TrafficCycleSnapshot>, release: () => void } {
  if (!isNodeUUID(uuid) || !validResetDay(resetDay))
    throw new Error('无效的节点或重置日')
  const admin = getAuthSession().authenticated
  const key = `${admin ? 'admin' : 'public'}:${uuid}:${resetDay}`
  let entry = entries.get(key)
  if (!entry) {
    entry = { uuid, day: resetDay, admin, value: shallowRef(trafficSnapshot('loading', trafficPeriod(resetDay), Date.now(), '正在读取周期计数')), refs: 0 }
    entries.set(key, entry)
  }
  const state = entry
  state.refs++
  void refreshTrafficCycles()
  if (!timer) {
    timer = setInterval(() => {
      const now = Date.now()
      for (const e of entries.values()) {
        const current = e.value.value
        // Display the new empty cycle at midnight while the next server read
        // arrives. The server owns and persists the actual reset and baseline.
        if (current.status === 'ready' && now >= current.period.end)
          e.value.value = { status: 'ready', period: trafficPeriod(e.day, now), asOf: now, up: 0, down: 0, reason: '新周期开始，等待下一次累计更新', diagnostic: 'ready' }
      }
      if (now - lastRefresh >= 30000)
        void refreshTrafficCycles()
    }, 1000)
  }
  let released = false
  return {
    snapshot: state.value,
    release() {
      if (released)
        return
      released = true
      if (--state.refs === 0)
        entries.delete(key)
      if (!entries.size) {
        clearInterval(timer)
        timer = undefined
        requestManager.abort(`traffic-counter:${admin ? 'admin' : 'public'}`)
      }
    },
  }
}
