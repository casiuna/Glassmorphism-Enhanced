import type { Page, Route } from '@playwright/test'

const FIXED_NOW = '2026-07-25T12:00:00.000Z'
const GIB = 1024 ** 3
const TIB = 1024 ** 4

const REGION_FIXTURES = [
  { code: 'US', name: '主控-洛杉矶', cpu: 'Intel Xeon Gold 6152 CPU @ 2.10GHz' },
  { code: 'HK', name: '香港边缘节点-超长名称布局测试', cpu: 'AMD EPYC 7551 32-Core Processor' },
  { code: 'JP', name: '东京-高负载', cpu: 'AMD EPYC 7B13 64-Core Processor' },
  { code: 'SG', name: '新加坡-A100', cpu: 'AMD EPYC 9654 96-Core Processor' },
  { code: 'DE', name: '法兰克福-2680', cpu: 'Intel Xeon CPU E5-2680 v4 @ 2.40GHz' },
  { code: 'GB', name: '伦敦-离线归档', cpu: 'Intel N100' },
  { code: 'TW', name: '台北-流量预警', cpu: 'Ampere Altra Max M128-30' },
  { code: 'AU', name: '悉尼-IPv6', cpu: 'AMD Ryzen 9 9950X 16-Core Processor' },
] as const

export interface VisualFixtureOptions {
  themeShort?: string
  userTags?: string
  firstNodeName?: string
  firstNodeUuid?: string
  themeSettings?: Record<string, unknown>
  transit?: boolean
  transitEnabled?: boolean
  transitRules?: string
  relayOffline?: boolean
  transitMissingCarrier?: boolean
  transitEmptyLink?: boolean
  transitLegacy?: boolean
  hiddenRelay?: boolean
  dark?: boolean
  earthRenderer?: 'cobe' | 'realistic' | 'tiled'
  colorVisionFriendly?: boolean
  viewMode?: 'card' | 'list'
  nodeCardSize?: 'mini' | 'compact' | 'comfortable' | 'large'
  freePriceNode?: boolean
  hideEarth?: boolean
  expiryThresholds?: boolean
  missingCpuMetricHistory?: boolean
  pingTaskOrdering?: boolean
  noPingTasks?: boolean
  multipleTelecomTasks?: boolean
  earthArcMode?: 'auto' | 'persistent' | 'upstream' | 'off'
  upstreamTags?: boolean
  missingGeoNode?: boolean
  loggedIn?: boolean
  generalCardKeys?: string[]
  detailMetricCardKeys?: string[]
  latestStatusWithoutTraffic?: boolean
  trafficMetricUnavailable?: boolean
  trafficMetricEmptyNode?: number
  trafficMetricZeroNode?: number
  trafficHistoryNode?: number
  legacyHistoryByHours?: boolean
  trafficMetricDelayMs?: number
  useNativeClock?: boolean
  trafficNow?: string
  trafficRenewalDay?: number
  trafficDistinctRenewalDays?: boolean
  trafficLimitType?: 'up' | 'down' | 'min' | 'max' | 'sum'
  trafficMetricMissingSide?: 'traffic.up' | 'traffic.down'
  trafficMetricGapNode?: number
  trafficMetricPeriodicGapNode?: number
  trafficMetricNullNode?: number
  trafficFirstNode?: { billing_cycle?: number, expired_at?: string, traffic_limit?: number | null }
  largeLifetimeTraffic?: boolean
}

function uuidFor(index: number): string {
  return `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
}

function buildClients(options: VisualFixtureOptions = {}) {
  return Object.fromEntries(Array.from({ length: 12 }, (_, index) => {
    const fixture = REGION_FIXTURES[index % REGION_FIXTURES.length]
    const uuid = index === 0 ? options.firstNodeUuid ?? uuidFor(index) : uuidFor(index)
    return [uuid, {
      uuid,
      name: options.firstNodeName !== undefined && index === 0
        ? options.firstNodeName
        : options.transit && index < 4 ? ['TargetNode', 'RelayNode', 'TargetB', 'RelayOther'][index]! : index < REGION_FIXTURES.length ? fixture.name : `${fixture.name}-${index + 1}`,
      cpu_name: fixture.cpu,
      virtualization: index % 3 === 0 ? 'docker' : 'kvm',
      arch: index % 4 === 0 ? 'aarch64' : 'x86_64',
      cpu_cores: index % 4 + 1,
      cpu_physical_cores: Math.max(1, index % 3 + 1),
      os: index % 2 === 0 ? 'Ubuntu 24.04.4 LTS' : 'Debian GNU/Linux 12',
      kernel_version: '6.8.0-visual-test',
      gpu_name: index === 3 ? 'NVIDIA A100 80GB PCIe' : '',
      ipv4: options.missingGeoNode && index === 11 ? '' : `192.0.2.${index + 10}`,
      ipv6: options.missingGeoNode && index === 11 ? '' : `2001:db8:abcd:${index + 1}::${index + 10}`,
      region: options.missingGeoNode && index === 11 ? '' : fixture.code,
      public_remark: index === 1 ? '长备注用于验证文本换行与裁切' : '',
      mem_total: (index % 4 + 1) * GIB,
      swap_total: index % 3 === 0 ? 2 * GIB : 0,
      disk_total: (index % 3 + 1) * 40 * GIB,
      version: '1.2.6-visual',
      weight: index,
      price: options.freePriceNode && index === 0 ? -1 : index === 5 ? 0 : 9.9 + index,
      billing_cycle: 365,
      auto_renewal: index % 2 === 0,
      currency: 'USD',
      expired_at: options.trafficDistinctRenewalDays
        ? `2027-10-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`
        : options.trafficRenewalDay !== undefined
          ? `2027-10-${String(options.trafficRenewalDay).padStart(2, '0')}T00:00:00.000Z`
          : options.expiryThresholds && index === 0
            ? '2026-07-30T12:00:00.000Z'
            : options.expiryThresholds && index === 1
              ? '2026-08-04T12:00:00.000Z'
              : index === 6 ? '2026-08-02T00:00:00.000Z' : '2027-07-25T00:00:00.000Z',
      group: index < 6 ? '生产' : '测试,边缘',
      tags: options.userTags !== undefined && index === 0
        ? options.userTags
        : options.upstreamTags && index >= 1 && index <= 3
          ? `upstream:${REGION_FIXTURES[index - 1]!.name}`
          : index % 2 === 0 ? 'core<jade>,visual<blue>' : 'edge<orange>',
      hidden: !!(options.hiddenRelay && index === 1),
      traffic_limit: index === 6 ? 2 * TIB : 20 * TIB,
      traffic_limit_type: options.trafficLimitType ?? 'sum',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: FIXED_NOW,
      ...(index === 0 ? options.trafficFirstNode : {}),
    }]
  }))
}

function buildStatuses() {
  return Object.fromEntries(Array.from({ length: 12 }, (_, index) => {
    const uuid = uuidFor(index)
    const offline = index === 5
    const highLoad = index === 2
    const trafficWarning = index === 6
    const memTotal = (index % 4 + 1) * GIB
    const diskTotal = (index % 3 + 1) * 40 * GIB
    return [uuid, {
      client: uuid,
      time: FIXED_NOW,
      cpu: offline ? 0 : highLoad ? 96.4 : 8 + index * 2.7,
      gpu: index === 3 ? 72.5 : 0,
      gpu_count: index === 3 ? 1 : 0,
      gpu_average_usage: index === 3 ? 72.5 : 0,
      gpu_detailed_info: index === 3 ? [{ name: 'NVIDIA A100', utilization: 72.5, memory_total: 80 * GIB, memory_used: 52 * GIB, temperature: 61 }] : [],
      ram: offline ? 0 : Math.round(memTotal * (0.28 + index * 0.025)),
      ram_total: memTotal,
      swap: index % 3 === 0 ? (index + 1) * 64 * 1024 ** 2 : 0,
      swap_total: index % 3 === 0 ? 2 * GIB : 0,
      load: offline ? 0 : 0.18 + index * 0.11,
      load5: offline ? 0 : 0.14 + index * 0.09,
      load15: offline ? 0 : 0.1 + index * 0.07,
      temp: offline ? 0 : 36 + index,
      disk: Math.round(diskTotal * (0.18 + index * 0.035)),
      disk_total: diskTotal,
      net_in: offline ? 0 : 32_000 + index * 91_000,
      net_out: offline ? 0 : 18_000 + index * 63_000,
      net_total_up: (index + 1) * 45 * GIB,
      net_total_down: trafficWarning ? 1.78 * TIB : (index + 1) * 62 * GIB,
      traffic_up: (index + 1) * 3 * GIB,
      traffic_down: (index + 1) * 5 * GIB,
      process: offline ? 0 : 72 + index * 4,
      connections: offline ? 0 : 140 + index * 17,
      connections_udp: offline ? 0 : 8 + index,
      online: !offline,
      uptime: offline ? 0 : (index + 3) * 86_400,
      message: '',
      updated_at: FIXED_NOW,
      ping: {
        1: { name: 'Tokyo', latest: offline ? -1 : 42 + index * 13, avg: 50 + index * 11, tail: 88 + index * 14, loss: offline ? 100 : index * 2.3, min: 32, max: 260 },
      },
    }]
  }))
}

const clients = buildClients()
const statuses = buildStatuses()

function buildRecords(uuid = uuidFor(0), options: VisualFixtureOptions = {}, requestedHours?: number) {
  const status = statuses[uuid] ?? statuses[uuidFor(0)]
  const nodeIndex = Object.keys(clients).indexOf(uuid)
  const isTrafficHistoryNode = options.trafficHistoryNode === nodeIndex
  const usesHourBoundedFixture = isTrafficHistoryNode && options.legacyHistoryByHours
  const hours = typeof requestedHours === 'number' && Number.isFinite(requestedHours)
    ? Math.max(1, requestedHours)
    : 1
  const recordCount = usesHourBoundedFixture ? 3 : 48
  return Array.from({ length: recordCount }, (_, index) => {
    const time = usesHourBoundedFixture
      ? new Date(Date.parse(FIXED_NOW) - (recordCount - 1 - index) * hours * 60 * 60 * 1000 / (recordCount - 1)).toISOString()
      : new Date(Date.parse(FIXED_NOW) - (47 - index) * 75_000).toISOString()
    const historyDelta = isTrafficHistoryNode
      ? usesHourBoundedFixture
        ? hours >= 13 && index === 1 ? { traffic_up: TIB, traffic_down: TIB } : { traffic_up: 0, traffic_down: 0 }
        : index === recordCount - 1 ? { traffic_up: TIB, traffic_down: 2 * TIB } : { traffic_up: 0, traffic_down: 0 }
      : { traffic_up: status.traffic_up, traffic_down: status.traffic_down }
    return {
      ...status,
      client: uuid,
      time,
      ...historyDelta,
      cpu: Math.max(1, Number(status.cpu) + Math.sin(index / 5) * 8),
      ram: Math.max(0, Number(status.ram) + index * 2 * 1024 ** 2),
      disk: Math.max(0, Number(status.disk) + index * 4 * 1024 ** 2),
      net_in: 80_000 + index * 12_000,
      net_out: 50_000 + index * 9_000,
    }
  })
}

const METRIC_KEYS = [
  'cpu.usage',
  'load.average',
  'memory.used',
  'memory.total',
  'swap.used',
  'swap.total',
  'temperature',
  'disk.used',
  'disk.total',
  'net.in.rate',
  'net.out.rate',
  'net.total.down',
  'net.total.up',
  'traffic.down',
  'traffic.up',
  'process.count',
  'connections.tcp',
  'connections.udp',
  'gpu.usage',
  'gpu.device.usage',
  'gpu.memory.used',
  'gpu.memory.total',
  'gpu.temperature',
  'ping.latency_ms',
  'ping.loss',
] as const

function metricValue(key: string, index: number): number {
  const values: Record<string, number> = {
    'cpu.usage': 22 + Math.sin(index / 4) * 12,
    'load.average': 0.45 + Math.sin(index / 6) * 0.2,
    'memory.used': 1.2 * GIB + index * 3 * 1024 ** 2,
    'memory.total': 4 * GIB,
    'swap.used': 260 * 1024 ** 2 + index * 1024 ** 2,
    'swap.total': 2 * GIB,
    'temperature': 44 + Math.sin(index / 5) * 5,
    'disk.used': 18 * GIB + index * 4 * 1024 ** 2,
    'disk.total': 80 * GIB,
    'net.in.rate': 420_000 + index * 13_000,
    'net.out.rate': 280_000 + index * 9_000,
    'net.total.down': 860 * GIB + index * 11 * GIB,
    'net.total.up': 540 * GIB + index * 8 * GIB,
    'traffic.down': 8 * GIB + index * 2 * GIB,
    'traffic.up': 5 * GIB + index * GIB,
    'process.count': 86 + index % 9,
    'connections.tcp': 220 + index * 2,
    'connections.udp': 12 + index % 4,
    'gpu.usage': 0,
    'gpu.device.usage': 0,
    'gpu.memory.used': 0,
    'gpu.memory.total': 0,
    'gpu.temperature': 0,
    'ping.latency_ms': 88 + Math.sin(index / 3) * 15,
    'ping.loss': index % 13 === 0 ? 8 : 1.5,
  }
  return values[key] ?? 0
}

function buildMetricResponse(
  payload: Record<string, unknown>,
  options: VisualFixtureOptions,
  pingTasks: Array<{ id: number, name: string }>,
) {
  const requested = Array.isArray(payload.metric_keys) ? payload.metric_keys.map(String) : METRIC_KEYS
  const entityIds = Array.isArray(payload.entity_ids)
    ? payload.entity_ids.map(String).filter(Boolean)
    : [typeof payload.entity_id === 'string' ? payload.entity_id : uuidFor(0)]
  const uuid = entityIds[0] ?? uuidFor(0)
  if (payload.aggregation === 'sum' && requested.length === 2 && requested.every(key => key === 'traffic.up' || key === 'traffic.down')) {
    const start = typeof payload.start === 'string' ? payload.start : FIXED_NOW
    const end = typeof payload.end === 'string' ? payload.end : FIXED_NOW
    const series = entityIds.flatMap((entityId) => {
      const nodeIndex = Math.max(0, Object.keys(clients).indexOf(entityId))
      if (options.trafficMetricEmptyNode === nodeIndex)
        return []
      const up = (nodeIndex + 1) * 45 * GIB
      const down = nodeIndex === 6 ? 1.78 * TIB : (nodeIndex + 1) * 62 * GIB
      return requested.filter(key => key !== options.trafficMetricMissingSide).map((key) => {
        const value = options.trafficMetricZeroNode === nodeIndex ? 0 : key === 'traffic.up' ? up : down
        const interval = 3600
        const count = Math.max(1, Math.ceil((Date.parse(end) - Date.parse(start)) / (interval * 1000)))
        const points = Array.from({ length: count }, (_, i) => ({
          time: new Date(Date.parse(start) + i * interval * 1000).toISOString(),
          value: options.trafficMetricNullNode === nodeIndex && i === 0 ? null : value / count,
          count: options.trafficMetricNullNode === nodeIndex && i === 0 ? 0 : 1,
        })).filter((_, i) => (options.trafficMetricGapNode !== nodeIndex || i !== 1)
          && (options.trafficMetricPeriodicGapNode !== nodeIndex || i % 2 === 0))
        return {
          metric_key: key,
          entity_id: entityId,
          type: 'sum',
          downsampled: true,
          downsample_algorithm: 'sum',
          // Reproduce Komari's adaptive interval inflation when fill is enabled.
          interval_seconds: options.trafficMetricPeriodicGapNode === nodeIndex && payload.fill_empty === true ? interval * 2 : interval,
          fill_empty: payload.fill_empty === true,
          count: points.length,
          points,
        }
      })
    })
    return { start, end, series, count: series.length }
  }
  const points = Array.from({ length: 48 }, (_, index) => ({
    time: new Date(Date.parse(FIXED_NOW) - (47 - index) * 75_000).toISOString(),
    index,
  }))
  const metricPingTasks = options.pingTaskOrdering
    ? [pingTasks[2]!, pingTasks[0]!, pingTasks[1]!]
    : pingTasks
  const series = requested
    .filter(key => !options.missingCpuMetricHistory || key !== 'cpu.usage')
    .flatMap((key) => {
      const taskList = key.startsWith('ping.') ? metricPingTasks : [null]
      return taskList.map(task => ({
        metric_key: key,
        entity_id: uuid,
        type: 'gauge',
        tags: task ? { task_id: String(task.id), task_name: task.name } : {},
        points: points.map(point => ({
          time: point.time,
          value: options.transit && task
            ? key === 'ping.loss' ? (task.id === 40 ? 2 : 1) : task.id === 40 ? 63 : 32 + (task.id - 10)
            : metricValue(key, point.index) + (task?.id ?? 0),
        })),
      }))
    })
  return { start: points[0].time, end: points.at(-1)?.time, series, count: series.length }
}

function jsonRpcResult(id: unknown, result: unknown) {
  return { jsonrpc: '2.0', id, result }
}

function withoutLatestTrafficFields(): Record<string, unknown> {
  return Object.fromEntries(Object.entries(statuses).map(([uuid, status]) => {
    const sanitized = { ...status } as Record<string, unknown>
    delete sanitized.traffic_up
    delete sanitized.traffic_down
    return [uuid, sanitized]
  }))
}

async function handleRpc(route: Route, clientFixtures = clients, options: VisualFixtureOptions = {}): Promise<void> {
  const payload = route.request().postDataJSON() as { id: unknown, method: string, params?: Record<string, unknown> }
  const uuid = typeof payload.params?.uuid === 'string' ? payload.params.uuid : typeof payload.params?.entity_id === 'string' ? payload.params.entity_id : uuidFor(0)
  const pingTasks = options.transit
    ? [
        { id: 10, name: '中国联通', interval: 60, loss: 1, weight: 0 },
        { id: 20, name: '中国电信', interval: 60, loss: 1, weight: 1 },
        { id: 30, name: '中国移动', interval: 60, loss: 1, weight: 2 },
        { id: 40, name: 'Relay-Target-v6', interval: 60, loss: 2, weight: 3 },
      ].filter(task => !options.transitMissingCarrier || task.id !== 20)
    : options.pingTaskOrdering
      ? [
          { id: 30, name: '浙江移动', interval: 60, loss: 0, weight: 0 },
          { id: 10, name: '浙江联通', interval: 60, loss: 0, weight: 1 },
          { id: 20, name: '浙江电信', interval: 60, loss: 0, weight: 2 },
        ]
      : options.multipleTelecomTasks
        ? [
            { id: 10, name: '中国联通', interval: 60, loss: 0, weight: 0 },
            { id: 20, name: '上海电信', interval: 60, loss: 0, weight: 1 },
            { id: 21, name: '广州电信', interval: 60, loss: 0, weight: 2 },
            { id: 22, name: '北京电信', interval: 60, loss: 0, weight: 3 },
            { id: 30, name: '中国移动', interval: 60, loss: 0, weight: 4 },
          ]
        : options.noPingTasks ? [] : [{ id: 1, name: 'Tokyo', interval: 60, loss: 3.2, weight: 1 }]
  const metricPingTasks = options.pingTaskOrdering
    ? [pingTasks[2]!, pingTasks[0]!, pingTasks[1]!]
    : pingTasks
  const pingRecords = pingTasks.flatMap(task => Array.from({ length: 48 }, (_, index) => ({
    task_id: task.id,
    client: uuid,
    time: new Date(Date.parse(FIXED_NOW) - (47 - index) * 75_000).toISOString(),
    value: options.transit ? task.id === 40 ? 63 : 32 + (task.id - 10) : index % 17 === 0 ? -1 : 76 + index + task.id,
  })))
  let result: unknown

  if (payload.method === 'public:queryMetrics' && options.trafficMetricUnavailable && payload.params?.aggregation === 'sum') {
    if (options.trafficMetricDelayMs && options.trafficMetricDelayMs > 0)
      await new Promise(resolve => setTimeout(resolve, options.trafficMetricDelayMs))
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ jsonrpc: '2.0', id: payload.id, error: { code: -32601, message: 'Method not found' } }),
    })
    return
  }

  if (payload.method === 'public:queryMetrics' && payload.params?.aggregation === 'sum' && options.trafficMetricDelayMs && options.trafficMetricDelayMs > 0)
    await new Promise(resolve => setTimeout(resolve, options.trafficMetricDelayMs))

  switch (payload.method) {
    case 'rpc.ping':
      result = 'pong'
      break
    case 'common:getNodes':
      result = clientFixtures
      break
    case 'common:getNodesLatestStatus':
      result = options.latestStatusWithoutTraffic ? withoutLatestTrafficFields() : statuses
      if (options.largeLifetimeTraffic) {
        result = {
          ...(result as Record<string, unknown>),
          [uuidFor(0)]: { ...statuses[uuidFor(0)], net_total_up: 100 * TIB, net_total_down: 200 * TIB },
        }
      }
      if (options.relayOffline)
        result = { ...(result as Record<string, unknown>), [uuidFor(1)]: { ...(result as Record<string, Record<string, unknown>>)[uuidFor(1)], online: false } }
      if (options.firstNodeUuid) {
        const { [uuidFor(0)]: first, ...others } = result as Record<string, Record<string, unknown>>
        result = { ...others, [options.firstNodeUuid]: { ...first, uuid: options.firstNodeUuid } }
      }
      break
    case 'common:getNodeRecentStatus':
      result = { count: 48, records: buildRecords(uuid) }
      break
    case 'common:getRecords':
      result = payload.params?.type === 'ping'
        ? { count: 48, records: pingRecords, tasks: pingTasks }
        : { count: 48, records: buildRecords(uuid, options, typeof payload.params?.hours === 'number' ? payload.params.hours : undefined) }
      break
    case 'public:getClientRecentRecords':
      result = buildRecords(uuid)
      break
    case 'public:getRecordsByUUID':
      result = { count: 48, records: buildRecords(uuid), load_type: 'all', has_gpu_data: false }
      break
    case 'public:getPingRecords':
      result = { count: 48, records: pingRecords, tasks: pingTasks }
      break
    case 'public:getPublicPingTasks':
      result = pingTasks
      break
    case 'public:listMetricDefinitions':
      result = METRIC_KEYS.map(name => ({ name, description: name, type: 'gauge', retention_days: 30 }))
      break
    case 'public:queryMetrics':
      result = buildMetricResponse(payload.params ?? {}, options, options.transitLegacy ? [] : pingTasks.filter(task => !options.transitEmptyLink || task.id !== 40))
      break
    case 'public:getPingMetricStats':
      result = !options.transitLegacy && (options.transit || options.pingTaskOrdering || options.multipleTelecomTasks)
        ? {
            start: FIXED_NOW,
            end: FIXED_NOW,
            interval_seconds: 60,
            stats: metricPingTasks.filter(task => !options.transitEmptyLink || task.id !== 40).map(task => ({
              entity_id: uuid,
              task_id: String(task.id),
              name: task.name,
              interval: task.interval,
              tags: { task_id: String(task.id), task_name: task.name },
              total: 48,
              valid: 48,
              loss: options.transit ? task.loss : 0,
              loss_approximate: false,
              min: 40 + task.id,
              max: 120 + task.id,
              avg: options.transit ? task.id === 40 ? 63 : 32 + (task.id - 10) : 80 + task.id,
              latest: 90 + task.id,
            })),
            count: metricPingTasks.length,
          }
        : { start: FIXED_NOW, end: FIXED_NOW, interval_seconds: 60, stats: [], count: 0 }
      break
    case 'public:getNodesInformation':
      result = Object.values(clientFixtures)
      break
    case 'public:getMe':
      result = { logged_in: options.loggedIn ?? false }
      break
    case 'public:getVersion':
    case 'common:getBackendVersion':
    case 'rpc.getVersion':
      result = { version: '1.2.6-visual', hash: 'visual' }
      break
    default:
      result = null
  }

  await route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify(jsonRpcResult(payload.id, result)),
  })
}

export async function installKomariFixture(page: Page, options: VisualFixtureOptions = {}): Promise<void> {
  const clientFixtures = Object.keys(options).length ? buildClients(options) : clients
  const settings = {
    transitCarrierPingEnabled: options.transitEnabled ?? options.transit ?? false,
    transitCarrierPingRules: options.transitRules ?? (options.transit ? 'RelayNode|TargetNode|Relay-Target-v6\nRelayNode|TargetB|Relay-Target-v6' : ''),
    themeMode: options.dark ? 'dark' : 'light',
    dataUpdateInterval: 60,
    rpcTransportMode: 'http',
    defaultViewMode: options.viewMode ?? 'card',
    nodeCardSize: options.nodeCardSize ?? 'compact',
    earthRenderer: options.earthRenderer ?? 'realistic',
    earthArcMode: options.earthArcMode ?? 'auto',
    hideEarth: options.hideEarth ?? false,
    stopEarth: true,
    visitorInfoEnabled: true,
    colorVisionMode: options.colorVisionFriendly ? '色觉友好' : '标准',
    hideAdminEntryWhenLoggedOut: false,
    hidePriceWhenLoggedOut: false,
    disablePageAnimation: true,
    homeQuickControlsEnabled: true,
    homeQuickControlPreset: '完整',
    homeToolsEnabled: true,
    generalCardPreset: '自定义',
    ...(options.detailMetricCardKeys ? { detailMetricCardPreset: '自定义', detailMetricCardKeys: options.detailMetricCardKeys.join('\n') } : {}),
    generalCardKeys: (options.generalCardKeys ?? (
      options.earthRenderer === 'tiled'
        ? ['onlineNodes', 'remainingValue', 'monthlyCost', 'totalTraffic', 'uploadSpeed', 'downloadSpeed']
        : ['memory', 'disk', 'remainingValue', 'totalTraffic', 'uploadSpeed', 'downloadSpeed']
    )).join('\n'),
  }

  if (options.useNativeClock) {
    await page.addInitScript(() => {
      localStorage.clear()
      // The real /admin -> /admin-app document bridge consumes this once.
      // Clearing it between documents would fabricate a native-admin 404.
      const officialRoute = sessionStorage.getItem('komariOfficialAppRoute')
      sessionStorage.clear()
      if (officialRoute)
        sessionStorage.setItem('komariOfficialAppRoute', officialRoute)
    })
  }
  else {
    await page.addInitScript(({ fixedNow }) => {
      localStorage.clear()
      const officialRoute = sessionStorage.getItem('komariOfficialAppRoute')
      sessionStorage.clear()
      if (officialRoute)
        sessionStorage.setItem('komariOfficialAppRoute', officialRoute)
      const NativeDate = Date
      class FixedDate extends NativeDate {
        constructor(...args: ConstructorParameters<typeof Date>) {
          super(args.length ? args[0] : fixedNow)
        }

        static now() {
          return new NativeDate(fixedNow).getTime()
        }
      }
      window.Date = FixedDate as DateConstructor
    }, { fixedNow: options.trafficNow ?? FIXED_NOW })
  }

  await page.route('**/api/public', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      status: 'success',
      message: 'ok',
      data: {
        allow_cors: true,
        custom_body: '',
        custom_head: '',
        description: '固定虚构节点视觉回归环境',
        disable_password_login: false,
        oauth_enable: false,
        oauth_provider: null,
        private_site: false,
        record_enabled: true,
        record_preserve_time: 720,
        ping_record_preserve_time: 720,
        sitename: 'Komari Visual Lab',
        theme: options.themeShort ?? 'Glassmorphism',
        theme_settings: { ...settings, ...options.themeSettings },
        visitor_audit_enabled: false,
      },
    }),
  }))
  await page.route('**/api/me', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ logged_in: options.loggedIn ?? false, username: options.loggedIn ? 'visual-admin' : 'visual-guest' }),
  }))
  await page.route('**/api/version', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ status: 'success', message: 'ok', data: { version: '1.2.6-visual', hash: 'visual' } }),
  }))
  await page.route('**/rpc2', (route) => {
    const payload = route.request().postDataJSON()
    if (payload.method === 'public:getPublicSettings') {
      return route.fulfill({ json: jsonRpcResult(payload.id, {
        theme: options.themeShort ?? 'Glassmorphism',
        theme_settings: { ...settings, ...options.themeSettings },
        sitename: 'Komari Visual Lab',
        description: '固定虚构节点视觉回归环境',
        private_site: false,
        custom_head: '',
        custom_body: '',
      }) })
    }
    return handleRpc(route, clientFixtures, options)
  })
  await page.route('https://ipwho.is/', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ success: true, ip: '2001:db8::25', city: 'Tokyo', region: 'Tokyo', country: 'Japan', connection: { org: 'Example Networks' } }),
  }))
}
