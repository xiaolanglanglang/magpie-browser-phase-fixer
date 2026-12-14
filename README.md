# Browser Phase Fixer

修复 Codex 通过 magpie 使用第三方模型时，独立的
`::browser-complete{...}` 消息被标成 `final_answer`、随后直接显示在聊天里的问题。

这类消息通常来自浏览器任务结束时返回的完成标记。如果模型只返回完成标记，
Codex 可能在显示浏览器状态后就结束本轮，没有给出最终答复。

## 做什么

这是一个 magpie 网关中间件（middleware）。它只处理 Responses API 中
内容恰好是一条独立 `::browser-complete{...}` 的助手消息，把：

```text
phase = "final_answer"
```

改成：

```text
phase = "commentary"
```

同时覆盖：

- 流式 `response.output_item.done`
- 流式 `response.completed` 的 `response.output`
- 非流式完整回复的 `output`

当完整响应仅含独立完成标记和可选的推理项，并以标记结尾时，中间件还会设置
`response.end_turn = false`（非流式为顶层 `end_turn`），请支持该字段的 Codex
继续请求模型。单个 `response.output_item.done` 事件只改消息阶段。

有正文、工具调用或其他输出项时保留原有的结束决定。

## 连续续写上限

默认最多连续自动续写 **5 次**。连续收到第 6 条独立完成标记时，插件仍会改写
`phase`，但不再设置 `end_turn`。可通过 Magpie 的插件选项调整上限，例如：

```sh
magpie plugin options browser-phase '{"maxFollowUps": 3}'
```

`maxFollowUps` 接受非负整数。设为 `0` 只改写消息阶段，设为 `1` 恢复原来的
单次续写行为。未设置或值无效时使用默认值。可用 `magpie plugin options browser-phase off`
清除插件选项，恢复默认设置。

插件从请求的 `input` 末尾向前统计连续完成标记，跳过推理项。正文、工具调用或
用户新消息会重置计数。此保护依赖网关传递请求状态和完整历史，无法阻止上游
自行返回 `end_turn: false`。续写会消耗额外的模型用量。

## 统计页面

插件同时提供一个「改写统计」页面，显示：

- 累计成功改写次数
- 今天和最近 7 天的次数
- 最近一次改写时间
- 最近 14 天的柱状图

这里的“成功改写”指中间件确实把一条独立的
`::browser-complete{...}` 消息从 `final_answer` 改成了 `commentary`。
通常一次浏览器任务计 1 次；它表示网关侧完成改写，不等同于 Codex
界面一定已经消费了这条消息。

统计不是 magpie 内置的业务指标。magpie 的中间件统计页只显示
`hooks`、`calls`、`avgMicros` 和 `failures`，其中 `calls` 是 hook
调用次数，不是改写次数；插件页面能读的内置数据也只有用量与供应商，
没有自定义统计接口。所以这里用插件自己的网关 hook 来数：

1. 中间件负责把 `phase` 改成 `commentary`；
2. `gateway.hooks.mjs` 在回复返回后看到的就是改写后的结果，
   每次命中只累加 1；
3. 结果写进页面目录下的 `stats-page/page/stats.js`，
   页面用 `<script>` 读取并每 3 秒刷新一次。

插件页面跑在 `sandbox="allow-scripts"` 的 iframe 里，`connect-src` 是
`'none'`，所以它不能 `fetch`、开 WebSocket，也不能连本地端口。把快照写成
同目录的脚本，是沙盒内唯一能持续拿到新数据的办法，也因此不需要额外监听端口。

### 快照格式

`stats.js` 是一行赋值，大小恒定（约 110 字节）：

```js
globalThis.__BPS__={"v":1,"n":4,"l":1781650000000,"s":"2026-11-27","d":[...]};
```

- `n` 累计改写次数，`l` 最近一次改写时间（毫秒时间戳），
  `s` 是 14 个日槽里第一个槽的日期，`d` 是这 14 个槽的每日次数。
- 不存日期键、不存每条消息的去重记录，所以每次写入的开销固定，
  不随历史增长；窗口滚动时旧槽位自然被丢掉。
- 写入先写临时文件再 `rename`，页面轮询不会读到写了一半的文件。

升级时如果 `~/.config/magpie/browser-phase-stats.json` 还在，
会读取一次它的累计数和最近 14 天的次数作为初始快照；旧的 `seen`
记录直接丢弃。旧文件本身不会被删除。

计数需要 magpie 的 Bun 插件宿主在运行（正常网关请求会拉起它，打开页面也会
预热）。`magpie web` 模式下页面首屏是打开瞬间的快照，之后靠轮询更新。

## 测试

```sh
npm test
```

测试使用 Node 内置的 `node:test`，没有第三方依赖。

## 安装

```sh
./install.sh
```

安装脚本会：

1. 把中间件、hook、`package.json`、`README.md` 和 `lib/` 复制到
   `~/.config/magpie/plugins/local/browser-phase/`，并复制 `stats-page/page/`；
   同时清掉旧版本的页面服务、日志扫描和跳转页；
2. 把该目录作为插件执行 `magpie plugin add`；
3. 打开 magpie 内置的 `middleware` 插件。

使用目录插件而不是单文件插件，可以让 magpie 的插件详情页正常读取
`README.md`。如果之前安装过单文件版本，再次执行安装脚本会自动移除旧登记。

magpie 会在一秒内重新加载中间件，不需要重启 Codex，也不需要改
`~/.codex/config.toml`。

## 检查

```sh
magpie plugin list
magpie plugin builtin
cat ~/.config/magpie/plugins/local/browser-phase/stats-page/page/stats.js
```

`middleware` 应显示为 `on`，列表中应出现
`~/.config/magpie/plugins/local/browser-phase`，其下应显示
`gateway middleware onEvent, onResponse`、网关 hook 和页面
`改写统计`。打开页面后应显示累计次数；第一次安装时通常为 0。

之后执行一次浏览器任务，独立的 `::browser-complete{...}` 应被 Codex
当作浏览器完成状态消费，而不是显示成最终回复；`stats.js` 里的 `n`
应增加 1，页面在 3 秒内跟上。

## 卸载

```sh
magpie plugin off browser-phase
magpie plugin rm browser-phase
```

统计快照在插件目录里，随插件一起移除。`~/.config/magpie/browser-phase-stats.json`
是旧版本留下的文件，不会被删除；如果不需要可以手动删掉。

如果不再需要任何 JS 网关中间件，再执行：

```sh
magpie plugin builtin off middleware
```
