# turn-rail

为 OpenCode Desktop 增加一条按「轮次」导航的竖向导航条。灵感来自 DeepSeek
Harness 的 turn rail：对话右侧一列细线，每条线是一轮用户输入，悬停可预览，
点击直接跳到该轮；当前轮次加粗高亮，正在运行的最后一轮会缓慢闪烁。

## 交互

- 每条细线对应一条用户消息（一轮）。
- 鼠标悬停或键盘聚焦：左侧弹出预览，显示轮次、用户输入和该轮回复的摘要。
- 点击：跳到该轮。跳转先把目标轮次所需的历史分页载入 store，再用 OpenCode
  自己的 `message.previous` / `message.next` 命令（与内置的上一轮/下一轮相同）
  走到目标；即使用户调整了时间线详细信息的密度、或目标行还没有被虚拟列表加载，
  也能定位。开始前会做一次 1px 的滚动，清除时间线之前的“fresh cursor”，让命令
  以当前视口顶部那一轮为基准。
- 当前视口顶部附近的那一轮会加粗；滚动对话时导航条会跟着更新。
- 长会话的导航条最多显示 420px 高，超出后可以在导航条内部滚动。
- 会话正在运行时，最后一轮会闪烁。
- 没有任何用户消息的会话不显示导航条。

## 安装

从 GitHub 安装到全局配置：

```powershell
opencode plugin add 'github:xzy1595476074/opencode-plugins#main::path:turn-rail'
```

`#main` 跟随分支，OpenCode 启动时和每 24 小时检查更新；需要固定版本时使用
`#v0.1.0` 或完整 commit。Desktop 的 GUI 插件只从全局配置加载，不要放进项目级配置。

本地开发时，把全局配置的 `plugins` 指向本目录：

```jsonc
// ~/.config/opencode/opencode.json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["<path-to-checkout>/turn-rail"]
}
```

本地目录需要保留 `node_modules`（服务器半部分需要 `@opencode/plugin`）和已经构建的
`dist/gui-experimental.cjs`。OpenCode 会监听配置和插件文件；若窗口没有立即刷新，
执行 `/reload` 或重新打开窗口即可。也可以使用命令面板里的 **Toggle turn rail**
（开关轮次导航条）隐藏/显示导航条，设置会保存在插件自己的存储里。

## 开发

```bash
npm install
npm run typecheck
npm run build       # 生成 dist/gui-experimental.cjs
npm run watch       # 边改边构建；OpenCode 会重新加载 GUI
```

## 数据来源

导航条只读取数据，不修改会话日志，也不会改变模型上下文：

1. 活动会话挂载时，通过 `message.list({ type: "user" })` 分页读取该会话中
   所有用户消息的「轮次大纲」，因此可以列出虚拟列表尚未加载的旧轮次。
2. 同时订阅 OpenCode 自己的 synced store（`data.session.message.list`），
   新消息会立即合并进来；同一个 id 以 store 内容为准。
3. 回复摘要来自 store 中两轮用户消息之间的 assistant 文本；尚未加载的旧轮次
   只显示用户输入。

跳转不依赖直接修改 URL hash：桌面端的地址栏是 `index.html`，而时间线光标
订阅的是应用内部路由，直接改 hash 只会改变地址栏，不会加载未挂载的轮次。
现在改为使用应用自己的上一轮/下一轮命令，先把历史分页载入，再逐步移动游标；
这和应用内置的“上一轮/下一轮”以及跳转对话框走的是同一条 cursor 路径。

## 限制

- GUI 插件 API 目前标记为 experimental，OpenCode 大版本升级后可能需要适配。
- 导航条是展示层；它不会隐藏、删除或改写任何一轮消息。
- 文件变更、压缩、系统消息不单独作为轮次；导航条以用户消息为边界。
- 如果未来 OpenCode 修改了时间线滚动容器的 `data-slot`、时间线 store 的分页
  API，或 `message.previous` / `message.next` 命令 id，需要同步更新
  `src/turn-rail.tsx` 里的选择器和跳转逻辑。

## 结构

```
src/index.ts       服务器半部分：只声明插件 id
src/gui.tsx        GUI 入口：样式、命令、session.header slot
src/turn-rail.tsx  浮动导航条、滚动跟踪、预览、跳转
src/turns.ts       消息去重、轮次构建、摘要裁剪
src/turn-rail.css  导航条与预览样式
```
