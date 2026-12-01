import { expect, test } from '@playwright/test'
import { setAuthSessionFromLogin } from '../../src/services/auth.service'
import { refreshTrafficCycles, subscribeTrafficCycle } from '../../src/services/trafficCycle.service'
import { trafficPeriod } from '../../src/utils/trafficCycle'

const uuid = '00000000-0000-4000-8000-000000000001'
const resetDay = 12

for (const initialAdmin of [false, true]) {
  test(`refreshes the current view immediately after ${initialAdmin ? 'logout' : 'login'} during a snapshot`, async () => {
    const original = globalThis.fetch
    const responses: Array<(value: Response) => void> = []
    const respond = (up: number) => {
      const now = Date.now()
      return new Response(JSON.stringify({ version: 1, timeZone: 'Asia/Shanghai', nodes: { [uuid]: { resetDay, period: trafficPeriod(resetDay, now), asOf: now, startedAt: now - 1000, lastSampleAt: now, up, down: 2 } } }), { headers: { 'Content-Type': 'application/json' } })
    }
    globalThis.fetch = () => new Promise(resolve => responses.push(resolve))
    setAuthSessionFromLogin(initialAdmin)
    const before = subscribeTrafficCycle(uuid, resetDay)
    let after: ReturnType<typeof subscribeTrafficCycle> | undefined
    try {
      await expect.poll(() => responses.length).toBe(1)
      setAuthSessionFromLogin(!initialAdmin)
      after = subscribeTrafficCycle(uuid, resetDay)
      const current = refreshTrafficCycles()
      responses[0]!(respond(999))
      await expect.poll(() => responses.length, { timeout: 1500 }).toBe(2)
      expect(after.snapshot.value.status).toBe('loading')
      responses[1]!(respond(42))
      await current
      expect(after.snapshot.value).toMatchObject({ status: 'ready', up: 42, down: 2 })
      expect(before.snapshot.value.status).toBe('loading')
    }
    finally {
      before.release()
      after?.release()
      for (const resolve of responses)
        resolve(respond(0))
      globalThis.fetch = original
      setAuthSessionFromLogin(false)
    }
  })
}
