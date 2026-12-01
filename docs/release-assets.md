# 发行附件命名与兼容计划

## v1.2.1：保留已发布名称和 URL

发行 Commit 固定为 `0332d5f7c73f7994ba21c01e4b739d04835120b1`，本轮不重命名、不删除、不替换附件，也不移动 Tag。

- 推荐普通用户：[komari-theme-Glassmorphism-build-0332d5f.zip](https://github.com/casiuna/Glassmorphism-Enhanced/releases/download/v1.2.1/komari-theme-Glassmorphism-build-0332d5f.zip)。这是唯一的公开原生主题 ZIP。
- 可选高级用户：[Glassmorphism-Enhanced-Full-0332d5f.tar.gz](https://github.com/casiuna/Glassmorphism-Enhanced/releases/download/v1.2.1/Glassmorphism-Enhanced-Full-0332d5f.tar.gz)。不能直接上传到主题管理器。

原生 ZIP 的 manifest 为 `Glassmorphism Enhanced` / `Enhanced` / `1.2.1`，根目录为 `komari-theme.json`、`preview.png`、`dist/`。Komari 按 manifest 识别主题，不靠上游下载文件名前缀；独立原生安装测试将真实附件字节以通用上传文件名提交，仍按 `Enhanced` 安装／升级。

## v1.3.0 候选附件

建议未来获准的新版本使用单一原生附件名：

```text
Glassmorphism-Enhanced-vX.Y.Z.zip
```

v1.3.0 本地打包已采用该命名。`scripts/package-traffic-cycle.py` 校验 Vite 构建的 manifest、BUILD 源码标识和文件内容后，输出单一公开主题 ZIP；旧名只在本地构建和已有 Full 工具链内部保留。Release 工作流待批准后使用 `Glassmorphism-Enhanced-Components-v1.3.0.tar.gz` 分发两个可直接导入的插件 ZIP 和 Helper 包，因此公开附件依然恰有一个 `.zip`。旧的 Tag、URL 和附件保持不变。

## 市场兼容性：只读评估，不更新市场

本轮只读核对了 [官方 updater 源码](https://github.com/komari-monitor/theme-market/blob/main/scripts/update-theme-releases.mjs)：它先找 catalog 当前文件名；没有匹配时，仅在 Release 恰有一个 `.zip` 时尝试唯一 ZIP，并读取根目录 manifest。新名字在此回退规则下具备兼容路径，但这不是保证所有旧消费者都兼容。

因此未来迁移方案应是：保持 `short: Enhanced`，每个新版本只发布一个新名原生 ZIP；Full 继续使用非 ZIP 的外层包。不要额外上传一个旧名兼容 ZIP 造成歧义。历史 v1.2.1 / v1.2.0 附件和所有已发布直链保持原样；安装器以 matrix 指向模块，而不是改变已发布包。需要更新 catalog 或其他消费者时，必须另行授权并测试，不能在本轮提交市场 Issue / PR 或修改市场版本。

没有执行市场 updater 或更新市场。市场对新附件的实际拉取与安装，须在获批发布后另行核实。
