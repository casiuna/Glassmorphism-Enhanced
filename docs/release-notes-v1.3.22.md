# Glassmorphism Enhanced v1.3.22

## 推荐安装：原生主题 ZIP

在 Komari 主题管理中上传 `Glassmorphism-Enhanced-v1.3.22.zip`，原位更新同名的 `Enhanced`，无需先删除旧主题。基本监控与手工线路无需伴生组件。既有 Tag、附件和下载地址保持不变。

## 从 v1.2.1 升级，有什么变化？

- **节点卡片**：合并网络速率、累计流量、到期信息和延迟区的布局，同排卡片等高。延迟区可在「三网（中转节点为中转）｜服务」之间切换；服务视图使用最多 3 个已有的 Komari Ping 任务（主题设置「服务延迟目标」），不新建探测任务，切换时卡片高度不变。回程与延迟圆点的垂直位置可在主题设置中分别微调。
- **收藏与长名称**：移除卡片右上角星标，让 IP 分数、类型和网络标签保留完整宽度；空间不足时先截断节点名称。仍可在详情页和列表视图收藏或取消收藏，首页「收藏」筛选不变。
- **厂商与 IP 标签**：`名称<厂商>` 标签默认显示为香槟金，也可用 `<厂商:颜色名>` 或 `<厂商:#rrggbb>` 指定颜色。IP 分数按健康度渐变着色。手工标签（如 `IP:80`、`原生IP`、`广播IP`）始终优先，旧的手工分类仍能读取，不要求清空节点标签。
- **自动 IP 画像（可选组件）**：在 Enhanced 管理面板按节点勾选「探测 IP 质量与类型」后，随同一轮回程探测查询 Net.Coffee。分数取其 `trust_score`；各地理来源一致且等于注册国时显示「原生」，一致但与注册国不同时显示「广播」，缺失或矛盾时显示「无法判断」；住宅／机房是独立标签。查询失败时保留上次有效结果。
- **自动回程（可选组件）**：三网各 10 个固定 TCP 目标，显示任一路径观测到的最佳线路（电信 CN2GIA > CN2GT > CTGNET > 163，联通 9929 > 10099 > 4837，移动 CMIN2 > CMI）；10099 接入 4837 记为 4837；未到达终点但已出现骨干的路径也计入。标签描述观测结果，不是商业线路认证。
- **访客可见范围**：Komari 1.6.0 未向 HTTP 钩子提供可核验的访客身份，因此本版不向访客展示自动线路与自动 IP 画像。手工配置的公开标签和线路、管理员视图均不受影响；原始探测证据仅管理员可见。
- **管理面板与流量**：单个探测结果无法解析时只跳过该节点并提示，不再锁住整页；插件策略或健康检查异常会分别说明原因。可选流量周期使用独立计数；没有设置的节点仍显示 Komari 原生累计流量（文案统一为「周期流量」）。

## 可选高级安装

主题更新本身不要求更新 Plugin 或 Helper；基础监控、手工线路和手工 IP 标签只需主题。自动回程与 IP 画像需要配套组件：回程插件 `enhanced-route-probe` 0.4.6 与节点 Helper 0.4.2（随 Components 包提供）。先升级插件，再逐台更换 Helper；插件仍接受旧版 Helper 的结果。正式发布的回程插件不申请 `allowHooks` 或 `allowSystemRPC`，不需要为访客摘要额外放权。

独立流量周期组件 `enhanced-traffic-cycle-0.1.1.zip` 不是基础监控的必装项。安装前备份主题和可选组件状态，切勿先卸载同名插件；Components／Full 的外层 `.tar.gz` 不能作为主题 ZIP 上传。参阅[伴生组件说明](https://github.com/casiuna/Glassmorphism-Enhanced/blob/main/docs/companion.md)、[流量周期指南](https://github.com/casiuna/Glassmorphism-Enhanced/blob/main/docs/traffic-cycles.md)及 [Full 安装说明](https://github.com/casiuna/Glassmorphism-Enhanced/blob/main/docs/full.md)。

## 已知限制

- Komari 1.6.0 是兼容性测试基线。隔离环境中确认了原生访客列表可用，但回程插件的匿名自动摘要保持关闭，不回传公开或隐藏节点的探测摘要。未验证 Komari 1.6.1 和私有部署中的实时公网线路。
- Net.Coffee 为第三方服务，可能拒绝或限流；IP 类型基于其地理与注册数据推断，不代表运营商认证。
- 回程标签描述观测结果，不保证商业线路、SLA 或每次探测都到达终点；不宣称生产跨月自动清零。

完整的开发版本记录见 [v1.3 开发日志](https://github.com/casiuna/Glassmorphism-Enhanced/blob/main/docs/development-notes-v1.3.md)。
