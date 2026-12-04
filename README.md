# OpenCode plugins

为 OpenCode Desktop 提供的本地优先 GUI 插件，灵感来自
[DeepSeek Harness 的插件](https://github.com/xzy1595476074/dsh-plugins)。

| 插件 | 功能 |
| --- | --- |
| [`provider-usage-hud`](provider-usage-hud) | 右下角浮窗：OpenCode Go 的滚动/周/月用量、重置时间、今日增量、今日在周/月额度中的位置、目标线。与 DSH 共用当日本地基线。 |
| [`turn-rail`](turn-rail) | 会话右侧的轮次导航条：悬停预览、点击跳转、当前轮高亮、运行中闪烁。 |

## 安装

需要 OpenCode Desktop 2.4.x 和 `opencode` CLI。安装命令会写入全局配置，
Desktop 的 GUI 插件只从全局配置加载。

```powershell
opencode plugin add 'github:xzy1595476074/opencode-plugins#main::path:provider-usage-hud'
opencode plugin add 'github:xzy1595476074/opencode-plugins#main::path:turn-rail'
```

PowerShell 保留单引号；Windows `cmd` 请把单引号换成双引号。

- `#main`：跟随 `main` 分支，OpenCode 启动时和每 24 小时检查更新。
- `#v0.1.0` 或完整 commit：固定版本，不自动更新；之后可用
  `opencode plugin update` 手动升级。
- 私有仓库也可以安装，使用本机已有的 Git 凭据。

安装后到 **Settings > Extensions > Plugins** 确认两个插件都出现，并打开一个
会话验证。修改配置或插件文件后，必要时执行 `/reload` 或重新打开窗口。

## 更新与移除

```sh
opencode plugin check
opencode plugin update
```

移除时使用 `opencode plugin remove`，或从全局
`~/.config/opencode/opencode.json(c)` 的 `plugins` 数组删除对应条目。

## 本地开发

每个子目录都是一个独立、自包含的 npm 包：

```sh
cd provider-usage-hud
npm ci
npm run typecheck
npm run compile
```

`dist/gui-experimental.cjs` 会随仓库提交，确保从 GitHub 安装时 GUI 半部分
已经存在，不依赖安装时的构建步骤。

构建脚本名用 `compile`，不要改回 `build`：OpenCode 的 Git 插件安装器在
Windows 上会把带有 `build`、`prepare`、`install`、`postinstall` 等脚本的
包误判为需要二次构建，导致 `git dep preparation failed`。

本地调试时，把子目录的绝对路径写进全局配置即可；日常使用 GitHub 版本时，
请移除这些本地路径，避免同一插件加载两次。

## 数据与隐私

- `provider-usage-hud` 只调用 OpenCode 自己的
  `GET /api/experimental/usage/limits`，不读取或保存 provider API Key。
- 今日增量使用 DSH 的本地基线文件
  `$DSH_HOME/provider-usage/baselines.json`（通常是
  `~/.dsh/provider-usage/baselines.json`）；文件不存在时会创建。基线只在本机，
  不会上传。
- `turn-rail` 只读取当前会话的消息用于生成轮次，不修改会话内容。

## 结构

```text
provider-usage-hud/   OpenCode Go 用量浮窗
turn-rail/            会话轮次导航条
.github/workflows/    typecheck 与 compile CI
```

两个插件都使用 OpenCode 的 experimental GUI API，升级 OpenCode 后如有 UI 或
DOM 变化，需要做小幅适配。
