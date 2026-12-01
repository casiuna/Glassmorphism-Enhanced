# Glassmorphism Enhanced v1.3.0

## 推荐安装：原生主题 ZIP

在 Komari 1.6.0 的主题管理上传 `Glassmorphism-Enhanced-v1.3.0.zip`，保留主题标识 `Enhanced`。基本监控与手工线路无需伴生组件。旧 Tag、附件和下载地址保持不变。

如需独立流量周期，从 `Glassmorphism-Enhanced-Components-v1.3.0.tar.gz` 解出 `enhanced-traffic-cycle-0.1.1.zip`，在 Komari 插件管理导入。各节点沿用已保存的重置日；未配置节点继续显示原生累计。新启用的节点只从当前读数起计，按北京时间月度归零，离线或计数器重置可能造成少量误差，不用于服务商账单核对。

已有插件状态通过同一 `short` 原位升级保留。请先备份旧 ZIP、托管主题配置和 `counters-v1.json`；不要卸载插件或先删除同名主题。具体安装及回退见[流量周期指南](https://github.com/casiuna/Glassmorphism-Enhanced/blob/main/docs/traffic-cycles.md)。

## 可选高级安装

Return Route Plugin / Helper 均为 0.3.1，原自动采集仍默认关闭；保留原协议、权限与三网布局，整合 TCP/UDP 汇总及更保守的 ASN 分类。请参见 [Full 安装说明](https://github.com/casiuna/Glassmorphism-Enhanced/blob/main/docs/full.md) 与[伴生组件说明](https://github.com/casiuna/Glassmorphism-Enhanced/blob/main/docs/companion.md)。Full 与 Components 外层 `.tar.gz` 都不能直接作为主题或插件导入。

本地验证目标为 Komari 1.6.0；不宣称生产跨月自动清零、实时回程识别或 Komari 1.6.1 已验收。
