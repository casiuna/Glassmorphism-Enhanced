'use strict'
// Route/principal guard pattern adapted from Transit (MIT).
// Copyright (c) 2026 yyy622hhh; Copyright (c) 2025 Tony Liu. See LICENSE.
// Komari's sandbox uses compatibility module names, not node: imports.
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const server = require('server')
const manifest = require('./komari-plugin.json')
const { Coordinator, policy, keys, UUID } = require('./protocol.cjs')
const { ClientRequestLimiter } = require('./request-limits.cjs')
const { Store } = require('./storage.cjs')

const ROOT = '/api/enhanced-route-probe/v1'
const coordinator = new Coordinator(() => crypto.randomBytes(24).toString('hex'))
const limiter = new ClientRequestLimiter()
const storage = new Store(fs, path, typeof __storageDir__ === 'string' ? __storageDir__ : '', coordinator)
storage.restore()

function json(res, status, data) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(data))
}
function admin(req) {
  const p = req.context && req.context.principal
  return p && p.type === 'user' && Array.isArray(p.roles) && p.roles.includes('admin')
    && req.headers['x-enhanced-route'] === '1'
    && (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin')
}
function agent(req) {
  const p = req.context && req.context.principal
  return p && p.type === 'agent' && UUID.test(p.client_uuid) ? p.client_uuid : null
}
function body(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json') || !req.body || req.body.length > 16384)
    throw new TypeError('bounded JSON required')
  return JSON.parse(req.body)
}
function route(method, name, isAdmin, handler, mutates = method === 'POST') {
  server.route(method, `${ROOT}/${name}`, async (req, res) => {
    const uuid = isAdmin ? null : agent(req)
    if (isAdmin ? !admin(req) : !uuid)
      return json(res, isAdmin ? 403 : 401, { error: 'authentication-required' })
    if (uuid) {
      const retry = limiter.take(uuid, name)
      if (retry) {
        res.setHeader('Retry-After', String(retry))
        return json(res, 429, { error: 'rate-limited' })
      }
    }
    try {
      const config = policy(await server.getConfig())
      if (!storage.healthy)
        storage.save()
      const value = handler(req, uuid, config)
      if (mutates)
        storage.save()
      return json(res, 200, value)
    }
    catch (error) {
      if (!storage.healthy)
        return json(res, 503, { error: 'storage-unavailable' })
      // Never echo raw request bodies, tokens, paths or exceptions into HTTP/logs.
      return json(res, error instanceof SyntaxError || error instanceof TypeError ? 400 : 409, { error: 'invalid-or-conflicting-request' })
    }
  })
}
/**
 * Visitor-visible node list, learned from Komari's own answers to anonymous visitors.
 *
 * A read-only response hook (allowHooks) on POST /api/rpc2 records the UUIDs Komari returned for
 * an ANONYMOUS `common:getNodes` / `public:getNodesInformation` call — Komari has already applied
 * hidden nodes and the private-site setting for that visitor. The list is valid for 60 seconds.
 * Anything we cannot positively identify as an anonymous, successful node-list answer is ignored;
 * an anonymous error (e.g. private site) records an empty list. No admin RPC is used.
 */
const VISIBILITY_TTL = 30000
let observedVisibility = null
// Any administrator WRITE (RPC admin:* other than get*/list*, or a non-GET /api/admin/* call)
// may hide or delete a node or switch the site to private. Such a request drops the learned list
// at once, so /public closes until Komari answers the next anonymous node-list call — this does
// not depend on the theme refreshing first. Changes outside HTTP (e.g. WebSocket admin RPC or the
// CLI) are bounded by the TTL.
const ADMIN_READ = /^admin:(?:get|list)/i
let hooksReady = false
function invalidateVisibility() {
  observedVisibility = null
}
function isAdminWrite(req) {
  try {
    const method = String((req && req.method) || 'GET').toUpperCase()
    const url = String((req && req.url) || '')
    if (url.startsWith('/api/admin/') || url === '/api/admin')
      return method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'
    if (!url.startsWith('/api/rpc2'))
      return false
    const text = bodyText(req.body)
    if (!text)
      return true // unreadable RPC body: assume it might be a write (fail closed)
    return [].concat(JSON.parse(text)).some(call => call && typeof call.method === 'string' && call.method.startsWith('admin:') && !ADMIN_READ.test(call.method))
  }
  catch {
    return true
  }
}
const NODE_LIST_METHODS = new Set(['common:getNodes', 'public:getNodesInformation'])
function anonymousPrincipal(req) {
  const context = req && req.context
  if (!context || typeof context !== 'object' || !('principal' in context))
    return false
  const p = context.principal
  return p === null || p === undefined || (typeof p === 'object' && (p.type === 'guest' || p.type === 'anonymous'))
}
function bodyText(value) {
  if (typeof value === 'string')
    return value
  const bytes = value instanceof Uint8Array ? value : value instanceof ArrayBuffer ? new Uint8Array(value) : null
  if (!bytes)
    return null
  // Byte-wise decode without relying on Buffer/TextDecoder in the sandbox. JSON structure and
  // the ASCII UUIDs survive; non-ASCII names may be mangled, which is fine — only UUIDs are used.
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192))
  return text
}
function observeNodeList(req, res) {
  try {
    if (!anonymousPrincipal(req))
      return
    const requestText = bodyText(req.body)
    const responseText = bodyText(res && res.body)
    if (!requestText || !responseText || requestText.length > 65536 || responseText.length > 4194304)
      return
    const calls = [].concat(JSON.parse(requestText))
    const replies = [].concat(JSON.parse(responseText))
    for (const call of calls) {
      if (!call || !NODE_LIST_METHODS.has(call.method))
        continue
      const reply = replies.find(r => r && r.id === call.id)
      if (!reply)
        continue
      if (res.statusCode !== 200 || reply.error) {
        // Komari refused the anonymous visitor (private site): nobody is publicly visible.
        observedVisibility = { uuids: new Set(), at: Date.now() }
        continue
      }
      const result = reply.result
      const uuids = Array.isArray(result)
        ? result.map(node => node && node.uuid)
        : result && typeof result === 'object' ? Object.keys(result) : null
      if (uuids && uuids.every(uuid => typeof uuid === 'string' && UUID.test(uuid)))
        observedVisibility = { uuids: new Set(uuids), at: Date.now() }
    }
  }
  catch {
    // Unparseable traffic is ignored; the summary simply stays closed when stale.
  }
}
async function visitorVisibleNodes() {
  if (!hooksReady)
    return null
  return observedVisibility && Date.now() - observedVisibility.at <= VISIBILITY_TTL ? observedVisibility.uuids : null
}
function registerVisibilityHooks() {
  // Native Komari 1.6.0 does not expose a trusted principal to HTTP hooks.
  // Its release manifest deliberately omits the permission.
  if (manifest.permissions?.allowHooks !== true)
    return
  // Hooks are read-only: they never change a request or response (return nothing, mutate nothing).
  // If either cannot be registered (allowHooks not approved), the anonymous summary stays closed.
  try {
    server.hook('request', 'POST /api/rpc2', (req) => {
      if (isAdminWrite(req))
        invalidateVisibility()
    })
    server.hook('request', '/api/admin/*', (req) => {
      if (isAdminWrite(req))
        invalidateVisibility()
    })
    server.hook('response', 'POST /api/rpc2', (req, res) => {
      observeNodeList(req, res)
    })
    hooksReady = true
  }
  catch {
    hooksReady = false
  }
}
function load() {
  registerVisibilityHooks()
  // Public, unauthenticated: route names and IP score/type only, and only for nodes that are
  // both enabled here and visible to anonymous visitors (server-side intersection).
  server.route('GET', `${ROOT}/public`, async (_req, res) => {
    try {
      const config = policy(await server.getConfig())
      let visible = null
      try {
        visible = await visitorVisibleNodes()
      }
      catch {
        visible = null
      }
      return json(res, 200, coordinator.publicSummary(config, visible instanceof Set ? visible : null))
    }
    catch {
      return json(res, 200, { schema: 1, nodes: {} })
    }
  })
  route('GET', 'snapshot', true, (_req, _uuid, config) => coordinator.snapshot(config))
  route('POST', 'tq-evidence', true, (req) => {
    const data = body(req)
    keys(data, ['uuid'])
    if (typeof data.uuid !== 'string' || !UUID.test(data.uuid))
      throw new TypeError('UUID required')
    return coordinator.tqEvidence(data.uuid)
  }, false)
  route('POST', 'tq-import', true, (req, _uuid, config) => {
    const data = body(req)
    keys(data, ['uuid', 'capture'])
    if (typeof data.uuid !== 'string' || !UUID.test(data.uuid))
      throw new TypeError('UUID required')
    return coordinator.importTq(data.uuid, data.capture, config)
  })
  route('GET', 'health', true, () => ({ schema: 1, version: manifest.version, storage: storage.healthy ? 'healthy' : 'unavailable', readAccess: 'admin-only' }))
  // Private installer checkpoint: contains short-lived leases, never request it
  // from the public theme or log it. Restore is bounded and requires policy OFF.
  route('GET', 'checkpoint', true, () => coordinator.exportState())
  route('POST', 'restore-node', true, (req, _uuid, config) => {
    const data = body(req)
    keys(data, ['uuid', 'node'])
    if (typeof data.uuid !== 'string' || !UUID.test(data.uuid))
      throw new TypeError('UUID required')
    return coordinator.restoreNode(data.uuid, data.node, config)
  })
  route('POST', 'register', false, (req, uuid) => {
    const data = body(req)
    keys(data, ['token', 'helper_version'])
    return coordinator.register(uuid, data.helper_version)
  })
  route('POST', 'enqueue', true, (req, _uuid, config) => {
    const data = body(req)
    keys(data, ['uuid', 'city'])
    const job = coordinator.enqueue(data.uuid, data.city, config)
    return { queued: true, job_id: job.id }
  })
  route('POST', 'poll', false, (req, uuid, config) => {
    const data = body(req)
    keys(data, ['token', 'helper_version'])
    return coordinator.poll(uuid, config, data.helper_version)
  })
  route('POST', 'result', false, (req, uuid, config) => coordinator.submit(uuid, body(req), config))
}
globalThis.load = load
globalThis.unload = () => storage.save()
