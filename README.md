# Glassmorphism Enhanced

基于 [Komari](https://github.com/komari-monitor/komari) 的第三方监控主题。保留毛玻璃设计，重点展示节点状态、流量和中国联通／电信／移动三网延迟。

[![Release](https://img.shields.io/github/v/release/casiuna/Glassmorphism-Enhanced?color=10b981)](https://github.com/casiuna/Glassmorphism-Enhanced/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue)](LICENSE)

> **v1.3.22**：新版节点卡片、IP 质量与类型、三网／中转／服务延迟，以及可选的回程识别和独立流量周期。参阅 [v1.3.22 发布说明](docs/release-notes-v1.3.22.md)和 [v1.3 逐版开发记录](docs/development-notes-v1.3.md)。正式下载状态以 [GitHub Releases](https://github.com/casiuna/Glassmorphism-Enhanced/releases) 为准。
>
> **前台卡片不显示重置日、周期日期或倒计时**，不增加流量区域高度。周期详情和逐台保存仅在后台「节点与卡片 → 流量周期」。未配置节点继续显示机器累计，不把机器累计冒充周期用量。
>
> v1.2.0 引入的顶部自定义标签和三网回程继续保留。原生 tags、ASN/upstream 和拓扑元数据不改写；手动线路优先，自动探测默认关闭，自动详细结果仅管理员可见。浏览器不会执行 traceroute、SSH 或远程 Shell。
>
> 实测兼容目标为 Komari **1.6.0**；**1.6.1 未实测**。普通主题安装只需原生 ZIP，手动线路不需要 Plugin、Helper、Full 或远程执行。自动采集是默认关闭的实验性选项，**尚未完成生产实时探测及可靠商业线路识别验收**，不影响基础主题使用。

![主题预览](docs/preview.png)

## 主要功能

- **顶部标签与线路摘要**：顶部多标签居中、长标签悬停可查看全文；线路固定三等分并将圆点和完整名称组内居中，不缩写、不省略。未知、过期、失败、模拟和协议冲突不显示为有效线路，私有证据留在管理员详情。
- **三网监控**：分别显示联通、电信、移动的延迟、丢包率和历史记录，支持多个 Ping 任务。
- **中转延迟**：可选 Transit Carrier Ping，使用 Relay 两段探测数据估算目标节点的三网质量。
- **独立流量周期**：每节点手动设置每月 1–31 日，上海午夜切换统计区间，短月份取月末、后续月份恢复原设定日期；保留原累计数据、历史图表和限额模式。
- **节点与界面**：多尺寸卡片、列表、节点详情、响应式布局、浅色／深色主题及可选地球可视化。
- **辅助工具**：节点对比、健康摘要、财务估算和 CSV／JSON 导出。
- **财务与汇率**：支持 SGD（新加坡元）等 13 种币种的费用估算与换算，支持在线汇率、缓存及手动调整。

## 普通主题安装（推荐）

1. 从 [GitHub Releases](https://github.com/casiuna/Glassmorphism-Enhanced/releases/latest) 下载原生主题 ZIP（v1.3.22 文件名为 `Glassmorphism-Enhanced-v1.3.22.zip`），不要下载 GitHub 的 Source code ZIP。
2. 在 **Komari 1.6.0 后台 → 主题管理**上传 ZIP，启用 **Enhanced**，刷新主页即可。它是预构建静态主题，不需要额外运行 Node.js、Bun、Python 或开发服务器；监控与 Ping 仍使用你已有的 Komari / Agent。
3. 管理员登录后，点击页头「Enhanced 管理 → 03 · 线路与延迟」，选择节点并填写联通／电信／移动三个名称；手动线路**无需 Plugin、Helper 或远控**。开关、TTL、三网 Ping 和 Transit 同属03；原JSON和可选采集诊断默认折叠，使用同一托管配置。主题自带兼容后台可桥接管理页，服务器内置 `/admin/theme_managed` 仍是原生编辑器，不由主题接管。依赖审计见 [后台与伴生组件说明](docs/settings-companion-audit.md)。
4. **如需周期配额**，从配套组件包解出 `enhanced-traffic-cycle-0.1.1.zip`，在原生「插件管理」上传并启用；在「Enhanced 管理 → 节点与卡片 → 流量周期」为各节点选择每月 1–31 日并保存。仅需要原生监控或手动线路时不必安装插件。无需填写 JSON 或修改 Agent。

五个一级分类为：**基础与首页、节点与卡片、线路与延迟、外观与背景、高级设置**。分类调整不删除原字段、默认值、未知设置或其他节点配置。

### 从旧 Enhanced 升级

先备份托管主题设置和旧 ZIP，再在主题管理器上传新 ZIP，保持 `short: Enhanced`，不要先删除旧主题。v1.2.0 / v1.1.1 的既有配置沿同一身份保留。v1.2.0 原 [Release](https://github.com/casiuna/Glassmorphism-Enhanced/releases/tag/v1.2.0) 保留用于历史下载和恢复。

若已使用流量周期插件，另备份 `data/plugin-data/enhanced-traffic-cycle/counters-v1.json` 和旧插件 ZIP。**原位上传新版插件，不要卸载**；确认原累计和设置仍在，再上传主题。新版会让所有已有重置日的节点开始累计（首次从当前读数起，不补账）。回退时先停用该插件、保留当前状态文件，再原位恢复上一对 ZIP 并重新启用；只有状态已丢失或异常时才考虑恢复备份。详见 [独立流量周期](docs/traffic-cycles.md)。

### 可选高级安装

需要统一安装／备份／回滚工具的高级用户可阅读 [Enhanced Full](docs/full.md)。Full `.tar.gz` 不能作为原生主题 ZIP 上传，**不是普通用户的必装项**。Plugin / Helper 的实验采集需要另外明确授权，不要求所有 VPS 安装，不在浏览器内执行远程 Shell。详细说明见 [可选伴生组件](docs/companion.md)。

本页为持续维护文档；v1.2.1 的历史 Tag 和已发布附件保持不变，其内部过时文档不会随此页更新。附件命名的后续兼容计划见 [发行附件说明](docs/release-assets.md)。

## 三网与中转

三网直连探测使用已有 Komari Ping 任务，支持中文运营商名称及常见英文别名。在「线路与延迟」中启用 Transit Carrier Ping，并按行填写：

```text
# 中转节点|目标节点|链路任务名
RelayNode|TargetNode|Relay-Target
```

Relay 需要三网探测任务和探测目标节点的链路任务。**字段顺序固定为「中转节点｜目标节点｜链路任务」**；使用 v1.0.5 之前的旧规则时，须手动交换前两列。

中转结果是两段数据的估算值，**不是目标节点直接测得的端到端延迟**。功能默认关闭；未匹配的节点继续显示直连探测。完整规则见 [Transit 配置说明](docs/transit-rules.md)。

## 流量说明

周期配置按 UUID 持久化在 Komari 托管主题设置中，不存 tags，也不只存浏览器。以 `Asia/Shanghai` 00:00:00 计算左闭右开区间 `[开始, 下次重置)`；改名或修改某一节点重置日不改变其他节点。

从 v1.3.0 起，配套插件定期读取 Agent 的 `net_total_up` / `net_total_down`，将差值记入该节点当前周期，沿用 `traffic_limit_type`。首次启用从当前读数开始，不补算以前的流量；关闭浏览器或重启 Komari 不会重置已经持久化的累计。到期仅归零插件里的周期用量，不修改原生累计、指标或历史图表。

未配置节点不建账；已配置但插件不可用时，不生成虚假周期余额。**流量统计只供日常估算**：Agent 离线、累计读数重置和采样边界可能造成少量误差，不保证与 VPS 服务商账单一致。不依赖完整周期历史。设置步骤、兼容性和限制见 [独立流量周期](docs/traffic-cycles.md)。

## 开发

需要 Node.js `^20.19.0` 或 `>=22.12.0`，以及 Bun 1.3.14。

```bash
bun install --frozen-lockfile
bun run dev
bun run type-check
bun run build
```

更新记录见 [CHANGELOG](CHANGELOG.md)，发布流程见 [docs/releasing.md](docs/releasing.md)，实际测试范围见 [验收说明](docs/full-validation.md)。

节点标签与线路设置见 [配置说明](docs/return-routes.md)，实验性采集安全边界见 [伴生模块说明](docs/companion.md)。真实路径采集、离线解析、隔离后端回放与生产实时闭环是不同证据；fixture 不能代替真实探测或商业线路认证。

## 来源与许可

基于 [Komari Glassmorphism](https://github.com/sanrokamlan-prog/komari-theme-Glassmorphism)，三网功能参考 [Glassmorphism Three-Network](https://github.com/vlongx/komari-theme-Glassmorphism-three-network)。保留原始作者 Tokinx、上游维护者 sanrokamlan 的署名与历史，其他第三方声明见 [THIRD_PARTY.md](THIRD_PARTY.md)。

- **小葵 · Claude Code**：功能开发、测试与版本文档。
- **Hermes Agent · OpenAI Codex**：代码复核、发布验收与仓库维护。

本项目采用 [MIT License](LICENSE)。
