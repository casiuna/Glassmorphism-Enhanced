# 回程识别准确率候选：本地验收与证据边界

本文件描述基于已发布 v1.2.1 的**未提交、未发布候选修复**，不表示 GitHub Release 或生产站点已经更新。正式 Tag/Commit `v1.2.1` / `0332d5f7c73f7994ba21c01e4b739d04835120b1` 保持不变。候选在原 `feat/enhanced-tags-return-routes` 工作树中验收；不连接生产 Komari、Agent 或 VPS，不自动启用远程执行。

## 根因与最小修复

1. 原分类器先用目标运营商专属 ASN 表筛选；因此电信、移动目标途经 AS10099、AS4837 时可能直接变为未知。候选对三网使用同一骨干表，目标运营商只解释方向。
2. 原判定将名称和完整性混在一起：至少两个本运营商匹配跳点、隐藏跳/缺失 ASN、目标到达状态共同决定能否产生可显示结果。候选将 `backbone`（有序、同 TTL 备选分组）、`coverage`（none / partial / supported）、`limitations` 与名称分离。`supported` 仅是当前多跳观测，不是完整路径或商业认证。
3. 原汇总比较完整 TTL/IP/ASN 序列；单个路由器 IP 变化便拒绝摘要。候选只比较已观测骨干组序列，保留独立原始路径。相同骨干可汇总名称，但不声称逐跳路径相同；不同骨干逐协议列出。单协议已知时保留其名称，标明“仅 UDP/TCP 观测”。目标 IP/端口绑定或采集时间不可比时不汇总。
4. 原卡片过滤所有 unknown / partial / different。候选只允许**有真实骨干 ASN 的当前结果**通过管理员既有访问边界，并保留“部分观测”“协议分歧”“仅单协议”等名称限制；无 ASN、过期、失败、fixture、历史 replay 仍不成为当前自动摘要。手动覆盖始终优先，原始证据仍仅管理员可见。
5. 原 Helper 按路径顺序即时外查，前一条可耗尽全部 8 次。候选先解析六条路径、全局去重公网 IPv4、消化有效正负缓存，再对三网/协议轮询查询。共享响应 IP、可见承载段边缘及中段优先于目标末跳。这只是选点启发式，不通过 IP 前缀补造 ASN，也不能保证选中每个关键骨干。

只折叠相邻相同的已观测骨干，保留 `10099 → 4837 → 10099`。同 TTL 多 ASN 用同 TTL 备选表达，不伪造先后。省略非骨干 ASN 不表示骨干直连，全部原始 ASN 仍在逐跳证据中。国际/国内骨干字样描述 ASN 词汇类别，不是跳点地理定位；首个、后续、末个已观测网络也不证明真实入口/落地边界。

AS4134 = 163，AS9808 = CMNET，AS4809 = CN2；不从 ASN 推断 GIA、GT、SLA 或产品质量。AS58563 仍保留在证据中，不自动补为 AS4134。只见 AS10099 就只显示 10099，不补 AS4837。

## 查询预算、诊断和兼容性

- 未缓存 Team Cymru 外查仍**每批最多 8 次**；每次含 DNS 子进程最长 2 秒、响应最多 4096 字节。正缓存 3600 秒、负缓存 300 秒、最多 512 IP，均未放宽。
- 节点本地 `cymruEnabled: true` **且** `cymruConsent: true` 才外查；默认关闭。私有、保留、组播和 IPv6 地址不外查。仍只联系固定 Team Cymru 服务，不发凭据、UUID 或整份报告。
- 将最多 16 秒留给整批 ASN 查询，仍受整体 164 秒 / 租约剩余减 16 秒的 deadline 约束。CDN DNS 时间计入同一 deadline，不再为每条路径重开 16 秒。trace 上限仍 20 TTL / 每条最多 25 秒；总时间不足时显式保留超时，不延长租约。
- `asnLookup` 保留既有 enabled / queries / cacheHits / failures。启用外查的新 Helper 额外输出可选整数 queryFailures / notQueried / budgetExhausted；三项必须一起出现，范围 0–80，满足 `queryFailures + notQueried = failures`、`budgetExhausted <= notQueried`。queryFailures 是失败 IP 证据数，含仍有效的负缓存，不等于新网络请求次数；notQueried 包含额度或 deadline 阻止的未查 IP，budgetExhausted 是其中额度不足的子集。查询所有权全批只记一次；每条路径各自记录所受影响。
- 旧报告缺少新诊断时仍可读取，UI 明确写“旧版未区分”，**不反推**失败与预算的拆分。新 Plugin 继续接受旧 Helper；**带新诊断的候选 Helper 必须配套候选 Plugin**，旧正式 Plugin 严格拒绝这些新字段。未放宽为任意元数据，也未改鉴权、UUID、租约、结果总大小或协议 schema 编号。
- schema2 的 11000 字节结果预算、schema3 的 14000 字节预算和原生 16 KiB 权限继续保留。过大证据仍明确失败，不能变成“成功路径”。

## trial-node 证据分层

### 本次用户提供的两轮生产观察

第一轮：用户报告 6 条正常结束、5 条到达、ASN 全空。第二轮：用户报告回传 accepted / completed，联通 TCP 显示 10099，部分电信/移动路径也实际包含 AS10099，部分末跳 AS58563，存在预算不足。

另有独立公网查询：8 次、7 成功、1 失败。成功结果为 AS4837（211.91.152.86、219.158.3.105）、AS4134（202.97.85.21、202.97.62.157）、AS58563（111.172.211.213）、AS9808（111.48.110.69、111.48.232.2）；219.158.71.177 失败，不填 ASN。

**本地没有取得上述两轮完整生产原始报告、逐协议 TTL/IP/ASN 绑定或用户对照截图文件。** 因此这些观察用于确定问题和构造回归要求，不能声称已做第二轮生产完整重放，不能把独立查询补入已保存路径，也不能给出 trial-node 修复后的实际线路或线上准确率百分比。

### 可取得的历史完整报告

私有 `test-results/v121/trial-node-real-trial/hubei-cdn-v1/` 保存的是 **2026-11-13 03:07–03:08 UTC、SSH 内存 collector、尚未安装 Helper 的历史批次**：6 条正常结束、4 条确认到达、ASN 为 0。它和本次用户说的生产两轮不是同一数据。离线回归核对 6 份原始 SHA-256、逐跳解析、到达状态和修复前后分类；没有 ASN 时继续未知是正确结果，不能把独立 ASN 查询或第三方报告拼入。

历史路径、真实逐跳 IP 和截图不打入主题 public/dist 或候选源码附件。只保留私有忽略目录内的复验结果。

### 构造样例

AS10099→AS4837、跨运营商、隐藏跳、同 TTL 备选、相同骨干不同 IP、协议骨干分歧、单协议失败、六路额度公平性均使用明确构造测试。浏览器 mock 中 Helper-shaped 数据只是验证显示分支，不是 Helper 实测或生产 API 响应。

在 60 个不同公网响应 IP、离线 WHOIS 替身全部成功的**公平性压力样例**中，同样 8 次额度：旧分配为 `[8,0,0,0,0,0]`，候选为 `[2,1,2,1,1,1]`（电 UDP/TCP、联 UDP/TCP、移 UDP/TCP）。这证明机会分配改善，不代表线上准确率从 1/6 提高到 6/6；8 次仍无法覆盖全部 60 个 IP。本轮不增加预算。是否需要有限提高预算，应等取得本次真实逐跳快照后，再量化关键跳覆盖、缓存命中和耗时。

## 第三方方法阅读与许可

只阅读固定提交，未复制、执行或打包第三方脚本：

- [ibsgss/TcpQuality](https://github.com/ibsgss/TcpQuality/tree/db52fc60523320fc4a34b5c369f28be38df21d13)，GPL-3.0，`runTcpQuality-core.sh` 的 route_label_from_ip_trace / query_cymru_asn 等。它去重 IP 后批量查 Team Cymru，保留线路顺序，并有隐藏跳重试/启发式处理；还含 IP 前缀推断 ASN、简化组合、按目标运营商推断的策略。候选只参考去重、顺序和隐藏跳不等于无线路的思路，不采用前缀补 ASN、猜隐藏后的骨干、额外探测重试、第三方补全服务或商业升级结论。
- [xykt/NetQuality](https://github.com/xykt/NetQuality/tree/e91cd4963c2676da0e12bcece8ccb145e04a6735)，AGPL-3.0，`net.sh` 的 nexttrace_test。它解析 NextTrace 逐跳 ASN/地区/组织，以入境及后续路径做分类，并有 Hidden / NoData；同时含 59.43 前缀覆盖 ASN、CN2GIA/GT 推断及 AS9808→CMI 等偏展示启发式。候选不照搬这些结论；AS9808 依本项目要求明确为 CMNET，不引入 NextTrace 依赖/API 或新后台服务。

原 MIT Transit ASN 词汇归属和许可文件保持不变。第三方阅读文件只在工作树外 scratch 中保存。

## 可执行验收入口

```bash
node node_modules/@playwright/test/cli.js test -c tests/request-manager.config.ts
python3 -m unittest discover -s tests/companion -p 'test_*.py'
node --test tests/companion/*.test.cjs
python3 tests/accuracy/review.py --capture-dir test-results/v121/trial-node-real-trial/hubei-cdn-v1
node node_modules/eslint/bin/eslint.js .
node node_modules/vue-tsc/bin/vue-tsc.js --build
node node_modules/vite/bin/vite.js build
python3 scripts/package-full.py --development
node tests/companion/integration.mjs
node tests/full/integration.mjs
node node_modules/vite/bin/vite.js build --mode visual-test
node node_modules/@playwright/test/cli.js test --retries=0
```

本地生产模式构建仅为隔离验收；`--development` 保留 dirty-source 拒绝正式交付的保护，不修改发行门禁。浏览器运行时依赖、Komari 1.6.0 / Agent 二进制和完整历史报告需由本地测试环境提供；缺失报告时不传 `--capture-dir`，只能产生构造样例比较，不能制造历史测量。不要运行会改版本并 stage 的 `scripts/publish.ts`。

## UI 与安全冻结范围

`ReturnRouteSummary.vue`、NodeCard、节点顶部标签、三列布局/样式、Ping、Transit、流量周期和 Full 安装器均不改。本轮唯一组件改动是 `ProtocolRouteEvidence.vue` 原有位置的骨干/查询诊断文字，未改 DOM 布局、class 或样式。自动采集、远控、Helper 安装仍不自动启用。候选未 commit / push / tag / Release / 更新市场 / 部署生产。
