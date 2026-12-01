'use strict'
const fs = require('fs')
const path = require('path')
const server = require('server')
const { Counter, configuration } = require('./counter.cjs')

const ROOT = '/api/enhanced-traffic-cycle/v1'
const directory = __storageDir__
const file = path.join(directory, 'counters-v1.json')
fs.mkdirSync(directory, { recursive: true })
let saved
if (fs.existsSync(file)) {
  const text = fs.readFileSync(file, 'utf8')
  if (text.length > 4194304)
    throw new Error('traffic state exceeds limit')
  saved = JSON.parse(text)
}
let counter = new Counter(saved)
let visibility = {}
let privateSite = true
let lastSync = 0
let pending = null
let healthy = true
function persist() {
  const temporary = path.join(directory, 'counters-v1.pending')
  fs.writeFileSync(temporary, JSON.stringify(counter.state), { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(temporary, file)
}
function administrator(req) {
  const p = req.context && req.context.principal
  return p && p.type === 'user' && Array.isArray(p.roles) && p.roles.includes('admin')
}
function reply(res, status, value) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(value))
}
function synchronize(force) {
  if (pending)
    return pending
  if (!force && healthy && Date.now() - lastSync < 5000)
    return Promise.resolve()
  pending = (async () => {
    // These are the only system RPC methods this plugin ever calls. All read-only.
    const [settings, latest, nodes] = await Promise.all([
      server.call('public:getPublicSettings', {}),
      server.call('common:getNodesLatestStatus', {}),
      server.call('public:getNodesInformation', {}),
    ])
    const configured = configuration(settings.theme_settings && settings.theme_settings.trafficCycleConfig)
    const nextVisibility = {}
    for (const node of Object.values(nodes))
      nextVisibility[node.uuid] = node.hidden === true
    const before = JSON.stringify(counter.state)
    try {
      const now = Date.now()
      counter.configure(configured, now)
      for (const uuid of Object.keys(configured))
        counter.observe(uuid, latest[uuid], now)
      if (JSON.stringify(counter.state) !== before || !fs.existsSync(file))
        persist()
      visibility = nextVisibility
      privateSite = settings.private_site === true
      healthy = true
      lastSync = now
    }
    catch (error) {
      counter = new Counter(JSON.parse(before))
      throw error
    }
  })().catch(() => {
    healthy = false
    throw new Error('traffic counter unavailable')
  }).finally(() => { pending = null })
  return pending
}
async function snapshot(req, res, force) {
  try {
    await synchronize(force)
    const admin = administrator(req)
    if (privateSite && !admin)
      return reply(res, 403, { error: 'authentication-required' })
    const now = Date.now()
    // A request exactly at a boundary may precede the cron callback. Roll the
    // tiny state here as well, without querying historical metrics or a browser baseline.
    const before = JSON.stringify(counter.state)
    const configured = {}
    for (const [uuid, row] of Object.entries(counter.state.nodes))
      configured[uuid] = { resetDay: row.resetDay }
    counter.configure(configured, now)
    if (JSON.stringify(counter.state) !== before)
      persist()
    const nodes = {}
    for (const uuid of Object.keys(counter.state.nodes)) {
      if (Object.hasOwn(visibility, uuid) && (admin || !visibility[uuid]))
        nodes[uuid] = counter.snapshot(uuid, now)
    }
    return reply(res, 200, { version: 1, timeZone: 'Asia/Shanghai', nodes })
  }
  catch {
    healthy = false
    return reply(res, 503, { error: 'traffic-counter-unavailable' })
  }
}
globalThis.load = () => {
  server.route('GET', `${ROOT}/snapshot`, (req, res) => snapshot(req, res, false))
  server.route('POST', `${ROOT}/sync`, (req, res) => {
    if (!administrator(req) || req.headers['x-enhanced-traffic'] !== '1' || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin'))
      return reply(res, 403, { error: 'authentication-required' })
    return snapshot(req, res, true)
  })
  server.cron('0 * * * * *', () => synchronize(true).catch(() => {}))
  // The first observation establishes a zero baseline even with no browser open.
  synchronize(true).catch(() => {})
}
globalThis.unload = () => persist()
