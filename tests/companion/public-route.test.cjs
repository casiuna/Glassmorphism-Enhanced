// Loads the real plugin entry (script.js) against a mocked Komari `server` module.
// Fixture data only: no Komari backend, no network, no probes.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')

const ROOT = path.resolve(__dirname, '../../companion/enhanced-route-probe')
const UUID = '00000000-0000-4000-8000-000000000001'
const HIDDEN = '00000000-0000-4000-8000-000000000002'

function loadPlugin(storage, { hookFails = false, experimentalHooks = true } = {}) {
  const routes = {}
  const hooks = {}
  const calls = []
  const server = {
    route: (method, url, handler) => { routes[`${method} ${url}`] = handler },
    hook: (kind, matcher, handler) => {
      if (hookFails)
        throw new Error('server.hook requires the "hook" permission (allowHooks)')
      hooks[`${kind} ${matcher}`] = handler
    },
    getConfig: async () => ({ enabled: true, nodes: JSON.stringify({ [UUID]: { enabled: true, city: 'tq-tcp' }, [HIDDEN]: { enabled: true, city: 'tq-tcp' } }) }),
    call: async (method) => {
      calls.push(method)
      throw new Error('system RPC not granted')
    },
  }
  const original = Module._load
  Module._load = function (request, parent, isMain) {
    return request === 'server' ? server : original.call(this, request, parent, isMain)
  }
  globalThis.__storageDir__ = storage
  // The repository is "type": "module"; Komari loads plugin entries as CommonJS. Run the
  // byte-identical sources from a private copy with a .cjs entry name.
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'route-plugin-'))
  for (const name of ['script.js', 'protocol.cjs', 'request-limits.cjs', 'storage.cjs', 'komari-plugin.json'])
    fs.copyFileSync(path.join(ROOT, name), path.join(copy, name === 'script.js' ? 'script.cjs' : name))
  // Only the simulated host can supply the trusted hook identity. Keep the
  // actual shipped manifest unchanged and test its fail-closed path separately.
  if (experimentalHooks) {
    const file = path.join(copy, 'komari-plugin.json')
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
    manifest.permissions.allowHooks = true
    fs.writeFileSync(file, JSON.stringify(manifest))
  }
  try {
    require(path.join(copy, 'script.cjs'))
    globalThis.load()
  }
  finally {
    Module._load = original
  }
  return { routes, hooks, calls }
}

async function request(handler, principal, headers = {}) {
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v
    },
    end(b) {
      this.body = b
    },
  }
  await handler({ headers, context: { principal }, body: '' }, res)
  return { status: res.statusCode, json: JSON.parse(res.body), headers: res.headers }
}

function seededStorage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'route-public-'))
  const at = new Date().toISOString()
  const node = {
    seenAt: Date.now(),
    lastStarted: Date.now(),
    latest: null,
    job: null,
    tqGood: { telecom: { label: 'CN2GIA', collectedAt: at } },
    ipGood: { source: 'net.coffee', fetchedAt: at, trustScore: 76, countryCode: 'us', registeredCountryCode: 'us', isPublicService: false, isResidential: false, isDatacenter: true, isVpn: false, isProxy: false, isTor: false, asn: 25820, isp: 'IT7 Networks Inc' },
  }
  fs.writeFileSync(path.join(dir, 'state-v1.json'), JSON.stringify({ schema: 1, nodes: { [UUID]: node, [HIDDEN]: structuredClone(node) } }))
  return dir
}

test('without a fresh anonymous node-list observation /public returns nothing and never calls system RPC', async () => {
  const storage = seededStorage()
  const { routes, calls, hooks } = loadPlugin(storage, { experimentalHooks: false })
  assert.deepEqual(Object.keys(hooks), [])
  const handler = routes['GET /api/enhanced-route-probe/v1/public']
  assert(handler, 'public route registered')
  for (const principal of [undefined, null, { type: 'guest' }, { type: 'user', roles: ['user'] }]) {
    const res = await request(handler, principal)
    assert.equal(res.status, 200)
    assert.deepEqual(res.json, { schema: 1, nodes: {} })
    assert.equal(res.headers['cache-control'], 'no-store')
    for (const leak of [UUID, HIDDEN, 'CN2GIA', '25820', 'IT7', 'token', 'lease'])
      assert(!JSON.stringify(res.json).includes(leak))
  }
  assert.deepEqual(calls, [], 'must not use admin-authority system RPC')
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'komari-plugin.json'), 'utf8'))
  assert.notEqual(manifest.permissions.allowSystemRPC, true)
  assert.notEqual(manifest.permissions.allowHooks, true)
})

function rpcExchange(method, result, { principal = null, status = 200, error } = {}) {
  const req = { method: 'POST', url: '/api/rpc2', headers: {}, body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params: {} }), context: { principal } }
  const res = { statusCode: status, headers: {}, body: JSON.stringify(error ? { jsonrpc: '2.0', id: 7, error } : { jsonrpc: '2.0', id: 7, result }) }
  return [req, res]
}

test('read-only hook: /public follows Komari\'s anonymous node list (hidden, deleted, private, stale)', async (t) => {
  const storage = seededStorage()
  const { routes, hooks } = loadPlugin(storage)
  const hook = hooks['response POST /api/rpc2']
  assert(hook, 'response hook registered on POST /api/rpc2 only')
  const pub = routes['GET /api/enhanced-route-probe/v1/public']
  const ask = async () => Object.keys((await request(pub, undefined)).json.nodes).sort()
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  // Anonymous visitor sees only UUID (HIDDEN is hidden in Komari).
  const [req, res] = rpcExchange('common:getNodes', { [UUID]: { uuid: UUID, name: 'Alpha' } })
  const before = JSON.stringify(res)
  assert.equal(hook(req, res), undefined)
  assert.equal(JSON.stringify(res), before, 'hook never modifies the response')
  assert.deepEqual(await ask(), [UUID])
  const visible = (await request(pub, undefined)).json
  assert.equal(visible.nodes[UUID].ip.score, 76)
  for (const leak of [HIDDEN, 'hops', 'lease', 'token', '106.37.68.13'])
    assert(!JSON.stringify(visible).includes(leak))
  // An administrator's answer (includes hidden nodes) is never recorded.
  hook(...rpcExchange('common:getNodes', { [UUID]: {}, [HIDDEN]: {} }, { principal: { type: 'user', roles: ['admin'] } }))
  assert.deepEqual(await ask(), [UUID])
  // Unknown request context is not trusted as anonymous.
  const [noCtx, noCtxRes] = rpcExchange('common:getNodes', { [UUID]: {}, [HIDDEN]: {} })
  delete noCtx.context
  hook(noCtx, noCtxRes)
  assert.deepEqual(await ask(), [UUID])
  // Node becomes hidden / deleted: the next anonymous answer no longer lists it.
  hook(...rpcExchange('public:getNodesInformation', []))
  assert.deepEqual(await ask(), [])
  hook(...rpcExchange('common:getNodes', { [UUID]: {} }))
  assert.deepEqual(await ask(), [UUID])
  // Private site: Komari refuses the anonymous call → nobody is public.
  hook(...rpcExchange('common:getNodes', null, { error: { code: -32001, message: 'unauthorized' } }))
  assert.deepEqual(await ask(), [])
  hook(...rpcExchange('common:getNodes', { [UUID]: {} }))
  // Byte bodies (as a sandbox may deliver them) work the same way.
  const [byteReq, byteRes] = rpcExchange('common:getNodes', { [UUID]: { name: '名称' } })
  hook({ ...byteReq, body: new TextEncoder().encode(byteReq.body) }, { ...byteRes, body: new TextEncoder().encode(byteRes.body) })
  assert.deepEqual(await ask(), [UUID])
  // Other methods and malformed bodies are ignored.
  hook(...rpcExchange('common:getNodesLatestStatus', { [HIDDEN]: {} }))
  hook({ body: '{not json', context: { principal: null } }, { statusCode: 200, body: '[]' })
  assert.deepEqual(await ask(), [UUID])
  // Older than 30 s: closed until a fresh anonymous observation.
  now += 30001
  assert.deepEqual(await ask(), [])
})

test('administrator snapshot is unchanged and still admin-only', async () => {
  const storage = seededStorage()
  const { routes } = loadPlugin(storage)
  const snapshot = routes['GET /api/enhanced-route-probe/v1/snapshot']
  const anonymous = await request(snapshot, undefined, { 'x-enhanced-route': '1' })
  assert.equal(anonymous.status, 403)
  const admin = await request(snapshot, { type: 'user', roles: ['admin'] }, { 'x-enhanced-route': '1', 'sec-fetch-site': 'same-origin' })
  assert.equal(admin.status, 200)
  assert.deepEqual(Object.keys(admin.json.nodes).sort(), [UUID, HIDDEN].sort())
})

// Regression (handoff): newly hidden node / site switched to private while a learned list is still
// fresh. No anonymous node-list call happens in between — nothing depends on the theme refreshing.
async function freshlyObserved() {
  const storage = seededStorage()
  const { routes, hooks } = loadPlugin(storage)
  const pub = routes['GET /api/enhanced-route-probe/v1/public']
  hooks['response POST /api/rpc2'](...rpcExchange('common:getNodes', { [UUID]: {}, [HIDDEN]: {} }))
  const ask = async () => Object.keys((await request(pub, undefined)).json.nodes).sort()
  assert.deepEqual(await ask(), [UUID, HIDDEN].sort())
  return { hooks, ask }
}
const admin = { type: 'user', roles: ['admin'] }
function adminRpc(method, params = {}) {
  return { method: 'POST', url: '/api/rpc2', headers: {}, body: JSON.stringify({ jsonrpc: '2.0', id: 9, method, params }), context: { principal: admin } }
}

test('site switched to private: the next anonymous /public is empty immediately', async () => {
  const { hooks, ask } = await freshlyObserved()
  const req = adminRpc('admin:editSettings', { private_site: true })
  const before = JSON.stringify(req)
  assert.equal(hooks['request POST /api/rpc2'](req), undefined)
  assert.equal(JSON.stringify(req), before, 'request hook never modifies the request')
  assert.deepEqual(await ask(), [])
})

test('node newly hidden or deleted through RPC or REST: /public is empty immediately', async () => {
  for (const req of [
    adminRpc('admin:editClient', { uuid: HIDDEN, hidden: true }),
    adminRpc('admin:deleteClient', { uuid: HIDDEN }),
    { method: 'POST', url: `/api/admin/client/${HIDDEN}/edit`, headers: {}, body: JSON.stringify({ hidden: true }), context: { principal: admin } },
    { method: 'DELETE', url: `/api/admin/client/${HIDDEN}`, headers: {}, body: '', context: { principal: admin } },
    { method: 'POST', url: '/api/rpc2', headers: {}, body: new TextEncoder().encode(JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'admin:getLogs' }, { jsonrpc: '2.0', id: 2, method: 'admin:editClient', params: { uuid: HIDDEN, hidden: true } }])), context: { principal: admin } },
    { method: 'POST', url: '/api/rpc2', headers: {}, body: '{garbled', context: { principal: admin } },
  ]) {
    const { hooks, ask } = await freshlyObserved()
    const hook = req.url.startsWith('/api/admin') ? hooks['request /api/admin/*'] : hooks['request POST /api/rpc2']
    hook(req)
    assert.deepEqual(await ask(), [], `${req.method} ${req.url}`)
  }
})

test('administrator reads do not close the summary', async () => {
  const { hooks, ask } = await freshlyObserved()
  hooks['request POST /api/rpc2'](adminRpc('admin:getLogs'))
  hooks['request POST /api/rpc2'](adminRpc('admin:listPlugins'))
  hooks['request /api/admin/*']({ method: 'GET', url: `/api/admin/client/${UUID}`, headers: {}, body: '', context: { principal: admin } })
  hooks['request POST /api/rpc2']({ method: 'POST', url: '/api/rpc2', headers: {}, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'common:getNodes' }), context: { principal: null } })
  assert.deepEqual(await ask(), [UUID, HIDDEN].sort())
})

test('without approved hooks the anonymous summary stays closed', async () => {
  const storage = seededStorage()
  const { routes, hooks } = loadPlugin(storage, { hookFails: true })
  assert.deepEqual(Object.keys(hooks), [])
  assert.deepEqual((await request(routes['GET /api/enhanced-route-probe/v1/public'], undefined)).json, { schema: 1, nodes: {} })
})
