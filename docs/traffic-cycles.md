# Glassmorphism Enhanced · 独立流量周期

这是供日常查看 VPS 流量的近似计数器，不是历史账务系统。设置每月几号，它就按北京时间在那天归零，随后继续累计；不查询整月历史，不补算过去用量。

## 安装与设置

1. 在 **Komari 1.6.0 → 插件管理**上传并启用 `enhanced-traffic-cycle-0.1.1.zip`。如果下载的是 Components 外层包，先解包，再上传内层 ZIP。
2. 上传并选择 `Glassmorphism-Enhanced-v1.3.0.zip`。主题标识继续使用 `Enhanced`。
3. 在「Enhanced 管理 → 节点与卡片 → 流量周期」选择每月重置日并逐台保存。已有日期自动沿用；未配置的节点不建账，保持原生累计显示。
4. 中途启用的节点从当时读数开始统计；后台简单显示「从启用时开始统计」。改变某台重置日会让该台从修改时重新累计，其他节点不变。

这个轻量插件使用 Komari 已有 Plugin 运行时，不是新的 Linux 服务，不安装或修改 Agent/Helper，也不依赖回程插件。需要批准 `node`、路由及 `allowSystemRPC` 权限；实现中只调用三个只读方法：`public:getPublicSettings`、`common:getNodesLatestStatus`、`public:getNodesInformation`，不写 Komari 原生数据库或指标设置。

## 计数和持久化

- 设置沿用原 `Enhanced` 托管主题字段 `trafficCycleConfig`，格式与逐节点选择器不变。
- 当前计数保存于 Komari 的 `data/plugin-data/enhanced-traffic-cycle/counters-v1.json`，按 UUID 隔离。每台仅保存重置日、当前周期、启用时间、上一读数及当前上下行小计，没有历史表。
- 使用 Plugin 自带的每分钟定时机制读取原生最新机器累计，将新旧读数之差累加。浏览器完全关闭也继续运行；访问快照时可以提前刷新，多个卡片共享一次小快照请求。
- 每次更新通过同目录临时文件和原子 rename 保存，普通 Komari/插件重启读取原状态继续累计。即使程序意外退出，最多损失尚未采到的少量增量；宿主机掉电的存储耐久性不作逐字节保证。
- 到每台重置日的 `Asia/Shanghai 00:00`，只清空插件中该台周期小计并重新建立读数基线，**不清空机器累计**。浏览器零点也会立即切成 0，随后读取服务端结果；后台重置不依赖这段浏览器逻辑。
- 若零点 Komari 没运行，下次启动直接进入当前周期，不试图补算停机期间的旧周期流量。
- 29/30/31 日遇短月份取当月最后一天，下月恢复原设定日；不使用固定 30 天相加。
- Agent 读数下降、归零、回绕或明显异常大跳变时跳过这次差值并重建基线，避免负值/巨大尖峰。原生字段未改变。
- 同周期离线后恢复且机器累计仍延续时，会计入可得的累计差；若离线跨越重置、Agent 计数器也重置，首次恢复只建立新基线。允许漏掉一小段，不为它引入历史补账。

前台维持既有上下行、已用、配额百分比和剩余布局。五种原有计费模式 up/down/sum/max/min 不变。已设置日期但插件不可用时显示「统计未连接」，不显示虚假的周期余额；未设置则仍显示机器累计。清浏览器缓存不会清零。

## 被替换的旧方案

`resolveTrafficMetrics` 及其完整历史覆盖/置信度分支已从运行代码删除；周期订阅不再调用 `public:queryMetrics`。不再要求周期前一小时基线、30/31天完整历史、35天保留、800小时聚合、历史修复或复杂补账。旧保留研究的测试/说明仅是历史记录，不是本实现的依赖，不运行其数据库实验。

安装与升级不要求修改 Komari 原生保留策略或启用回程探测。

## 维护与备份

升级前保留旧的两个 ZIP、主题设置和 `data/plugin-data/enhanced-traffic-cycle/counters-v1.json`。同 `short` 原位更新插件保留该目录及状态格式，不需要迁移或重填日期。同一周期内的现有计数继续使用；新启用的已配置节点从当前读数起计。确认插件运行和计数后，再原位上传主题。

回退时停用插件，保留最新状态和诊断证据，再原位上传上一版插件和主题，核对后重新启用。若退回此前的限范围包，只有它原本支持的节点继续累计，其余条目会保留但停计。**不要删除插件**：删除会移除私有数据。仅当状态损坏或丢失时，在插件停用后根据备份时间和可能损失的增量决定是否恢复。普通重启无须手工操作。

## 验证入口

```bash
node node_modules/@playwright/test/cli.js test -c tests/request-manager.config.ts traffic-cycle.spec.ts route-accuracy.spec.ts return-route-summary.spec.ts
node node_modules/vite/bin/vite.js build
node node_modules/@playwright/test/cli.js test tests/visual/traffic-cycle.spec.ts
python scripts/package-traffic-cycle.py
node tests/traffic-cycle/native.mjs
node node_modules/vue-tsc/bin/vue-tsc.js --build
node node_modules/eslint/bin/eslint.js .
```

浏览器运行需已有 Playwright Chromium 及系统依赖。测试使用可控隔离时间覆盖午夜和短月；原生集成用官方 Komari 和 Agent 验证两套实际 ZIP 原位升级、持久化和服务重启。旧 ZIP 只作为升级测试输入，不进入发行包；本地测试不替代生产真实午夜验证。
