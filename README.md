# Browser Phase Fixer

修复 Codex 通过 magpie 使用第三方模型时，独立的
`::browser-complete{...}` 消息被标成 `final_answer`、随后直接显示在聊天里的问题。

这类消息通常来自浏览器任务结束时返回的完成标记。中间件只识别内容恰好是一条
独立 `::browser-complete{...}` 的助手消息，把 `phase` 从 `final_answer`
改为 `commentary`，让 Codex 将其作为浏览器完成状态消费，而不是普通最终回复。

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

不会改动消息正文、普通最终回复、工具调用或其他事件。指令后面还有正文时仍保持
`final_answer`。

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
调用次数，不是改写次数。插件页面也没有读取自定义统计的接口，所以这里使用：

1. 中间件在成功改写时输出固定日志标记；
2. 插件的本地页面服务读取 magpie 的 `app.log` 和 `app.old.log`；
3. 统计结果持久化到 `~/.config/magpie/browser-phase-stats.json`，
   因此 magpie 或插件重启后不会清零。

页面服务监听 `127.0.0.1:3491`，可以在插件选项里通过 `statsPort`
修改端口。计数从安装这个版本后开始累计；升级前没有日志标记，无法回填历史。
如果 magpie 不是桌面应用而是通过 `magpie serve` 等方式运行，可能没有
`app.log`，页面会显示为 0。

magpie 热更新时新旧实例会短暂同时运行。如果 `3491` 暂时被旧实例占用，
插件会在后台重试约 60 秒，不再因此把整个插件标记为加载失败；重试期间
`gateway middleware` 仍可正常改写浏览器完成消息。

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

1. 把中间件、`package.json` 和 `README.md` 复制到
   `~/.config/magpie/plugins/local/browser-phase/`，并复制 `stats-page/`；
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
curl http://127.0.0.1:3491/api/stats
```

`middleware` 应显示为 `on`，列表中应出现
`~/.config/magpie/plugins/local/browser-phase`，其下应显示
`gateway middleware onEvent, onResponse` 和页面
`改写统计`。打开页面后应显示累计次数；第一次安装时通常为 0。

之后执行一次浏览器任务，独立的 `::browser-complete{...}` 应被 Codex
当作浏览器完成状态消费，而不是显示成最终回复；统计页的总数应增加 1。

## 卸载

```sh
magpie plugin off browser-phase
magpie plugin rm browser-phase
```

卸载插件不会删除 `~/.config/magpie/browser-phase-stats.json`；如果需要
清空统计，可手动删除该文件。

如果不再需要任何 JS 网关中间件，再执行：

```sh
magpie plugin builtin off middleware
```
