'use strict'
// Small current-period counter. No metric history, database, or browser state.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const OFFSET = 8 * 3600000
const validDay = day => Number.isInteger(day) && day >= 1 && day <= 31
const validCounter = n => Number.isSafeInteger(n) && n >= 0
function period(day, now) {
  if (!validDay(day) || !Number.isFinite(now))
    throw new TypeError('invalid reset date')
  const local = new Date(now + OFFSET)
  const y = local.getUTCFullYear()
  const m = local.getUTCMonth()
  const boundary = (year, month) => Date.UTC(year, month, Math.min(day, new Date(Date.UTC(year, month + 1, 0)).getUTCDate())) - OFFSET
  const start = boundary(y, m)
  return now >= start ? { start, end: boundary(y, m + 1) } : { start: boundary(y, m - 1), end: start }
}
function configuration(raw) {
  if (raw === undefined || raw === null || raw === '')
    return {}
  const value = typeof raw === 'string' ? JSON.parse(raw) : raw
  if (!value || value.version !== 1 || value.timeZone !== 'Asia/Shanghai' || !value.nodes || Array.isArray(value.nodes) || typeof value.nodes !== 'object' || Object.keys(value.nodes).length > 5000)
    throw new TypeError('invalid traffic configuration')
  for (const [uuid, node] of Object.entries(value.nodes)) {
    if (!UUID.test(uuid) || !node || !validDay(node.resetDay))
      throw new TypeError('invalid node reset date')
  }
  return value.nodes
}
class Counter {
  constructor(saved) {
    this.state = saved || { version: 1, nodes: {} }
    if (this.state.version !== 1 || !this.state.nodes || typeof this.state.nodes !== 'object' || Array.isArray(this.state.nodes) || Object.keys(this.state.nodes).length > 5000)
      throw new TypeError('invalid saved counter')
    for (const [uuid, row] of Object.entries(this.state.nodes)) {
      if (!UUID.test(uuid) || !row || !validDay(row.resetDay) || !validCounter(row.up) || !validCounter(row.down) || !Number.isFinite(row.periodStart) || !Number.isFinite(row.periodEnd) || !Number.isFinite(row.startedAt) || !Number.isFinite(row.lastAt) || (row.lastUp !== null && !validCounter(row.lastUp)) || (row.lastDown !== null && !validCounter(row.lastDown)))
        throw new TypeError('invalid saved node counter')
    }
  }

  configure(nodes, now) {
    for (const uuid of Object.keys(this.state.nodes)) {
      if (!nodes[uuid])
        delete this.state.nodes[uuid]
    }
    for (const [uuid, config] of Object.entries(nodes)) {
      const range = period(config.resetDay, now)
      const previous = this.state.nodes[uuid]
      const changed = !previous || previous.resetDay !== config.resetDay
      if (changed || previous.periodStart !== range.start) {
        this.state.nodes[uuid] = { resetDay: config.resetDay, periodStart: range.start, periodEnd: range.end, startedAt: changed ? now : range.start, lastAt: 0, lastUp: null, lastDown: null, up: 0, down: 0 }
      }
    }
  }

  observe(uuid, sample, now) {
    const row = this.state.nodes[uuid]
    if (!row || !sample || sample.online === false)
      return
    const at = Date.parse(sample.time)
    const up = sample.net_total_up
    const down = sample.net_total_down
    if (!Number.isFinite(at) || at < row.periodStart || at > now + 60000 || at <= row.lastAt || !validCounter(up) || !validCounter(down))
      return
    if (row.lastUp !== null && row.lastDown !== null) {
      const deltaUp = up - row.lastUp
      const deltaDown = down - row.lastDown
      // Generous VPS sanity cap (~146 Gbps), scaled for offline intervals.
      // Counter resets or implausible jumps rebase both directions, never spike.
      const maximum = 1024 ** 4 * Math.max(1, (at - row.lastAt) / 60000)
      if (deltaUp >= 0 && deltaDown >= 0 && deltaUp <= maximum && deltaDown <= maximum && Number.isSafeInteger(row.up + deltaUp) && Number.isSafeInteger(row.down + deltaDown)) {
        row.up += deltaUp
        row.down += deltaDown
      }
    }
    row.lastUp = up
    row.lastDown = down
    row.lastAt = at
  }

  snapshot(uuid, now) {
    const row = this.state.nodes[uuid]
    if (!row)
      return null
    return { resetDay: row.resetDay, period: { start: row.periodStart, end: row.periodEnd }, asOf: now, up: row.up, down: row.down, startedAt: row.startedAt, lastSampleAt: row.lastAt || null }
  }
}
module.exports = { Counter, UUID, configuration, period }
