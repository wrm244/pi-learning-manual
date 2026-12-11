---
title: "第 60 章 TUI 终端界面"
description: "Pi 的交互模式不是简单的 `console.log`，而是一套组件化终端界面。本章解释：`Component.render(width)` 如何产生终端行；组件树、焦点、Overlay 和输入事件如何工作；主屏与备用屏的区别；…"
---

# 第 60 章 TUI 终端界面

## 本章目标

Pi 的交互模式不是简单的 `console.log`，而是一套组件化终端界面。本章解释：

- `Component.render(width)` 如何产生终端行。
- 组件树、焦点、Overlay 和输入事件如何工作。
- 主屏与备用屏的区别。
- 差分渲染为什么能减少闪烁。
- Agent 流式事件如何驱动界面更新。
- 扩展应该如何安全地使用 `ctx.ui`。

## 前置知识

建议先读第 12、18、20、23、28、42、54 章。TUI 涉及对象建模、字符串宽度、事件循环和异步流。

## 关键术语

| 术语 | 含义 |
|---|---|
| Component | 实现 `render(width)`、可组合的界面单元 |
| 差分渲染 | 只更新相对上一帧变化的终端行 |
| 主屏 | 保留终端滚动历史的普通屏幕 |
| 备用屏 | 临时接管全屏、退出后恢复原内容的屏幕 |
| Overlay | 覆盖在基础界面之上的临时交互层 |
| 焦点 | 当前接收键盘输入的组件 |

## 源码位置

```text
packages/tui/src/
packages/tui/README.md
packages/coding-agent/src/modes/interactive/
packages/coding-agent/src/core/extensions/
```

`@earendil-works/pi-tui` 是通用终端 UI 库，coding-agent 在它之上构建 Pi 的交互模式。

## 终端界面不是网页

浏览器有 DOM、布局引擎和自动重绘；终端只有字符缓冲区、光标、控制序列和输入字节。TUI 库需要自己处理：

- 文本可见宽度，包括中文宽字符和 ANSI 颜色码。
- 每次更新哪些行。
- 光标位置、焦点和滚动。
- 键盘、鼠标、粘贴和终端尺寸变化。
- ANSI 转义序列不会被用户看到。

Pi 的核心抽象很小：

```ts
interface Component {
  render(width: number): readonly string[];
  handleInput?(data: string): void;
  handleMouse?(event: TuiMouseEvent): TuiMouseEventResult | undefined;
  capturesViewportInput?: boolean;
  invalidate(): void;
}
```

`render(width)` 返回若干行字符串；每一行在可见宽度上不能超过 `width`。`invalidate()` 告诉组件丢弃缓存，下一次需要重新计算。

### 把终端想成一块画布，不是一张网页

| 对象 | 类比 | 职责 |
|---|---|---|
| `ProcessTerminal` | 显示器与键盘驱动 | 把字节写到终端、读取按键 |
| `Component.render(width)` | 画格子的人 | 给定宽度，产出若干终端行 |
| root container | 版面总框 | 组合消息区、输入框、状态栏 |
| Overlay | 临时贴在屏幕上的便签 | 确认框、选择器、命令面板 |

组件不是 DOM：没有浏览器布局引擎，也没有 CSS。所有“排版”都来自组件在给定宽度下自己算出的行。宽度变化时必须重新渲染，这就是 `render(width)` 把宽度当参数的原因。

## 组件树与渲染循环

```mermaid
flowchart TD
    T["TUI"] --> Root["root container"]
    Root --> Transcript["消息区 / ScrollView"]
    Root --> Editor["Editor 输入框"]
    Root --> Status["状态栏"]
    T --> Overlay["Overlay"]
    T --> Terminal["ProcessTerminal"]
    Event["Agent event"] --> State["更新组件状态"]
    State --> Inv["invalidate()"]
    Inv --> Request["requestRender()"]
    Request --> Render["render(width)"]
    Render --> Diff["比较上一帧"]
    Diff --> Escape["生成 ANSI 更新"]
    Escape --> Terminal
```

终端尺寸变化时，所有依赖宽度的组件都要重新布局。`requestRender()` 只是请求下一帧，不应在渲染函数内部递归调用它。

## 差分渲染

如果每收到一个 text delta 就清屏并重画全部内容，屏幕会闪烁，滚动位置也会丢失。Pi 的渲染器会保存上一帧并尽量只更新变化的部分：

```mermaid
flowchart LR
    A["上一帧 lines"] --> C["compare"]
    B["下一帧 lines"] --> C
    C -->|相同| Skip["跳过"]
    C -->|不同| Patch["输出变化的行"]
    Patch --> Screen["终端"]
```

差分渲染要求组件输出稳定。如果组件每次随机生成不同字符串，即使内容语义没变，也会被当成全屏变化。颜色和光标控制序列也要一致，否则比较结果会失真。

## 主屏与备用屏

Pi 提供两种渲染器：

- `TuiMainScreen`：写入终端主缓冲区，保留 scrollback。适合聊天记录式应用。
- `TuiAltScreen`：切到备用缓冲区，使用固定 viewport，由应用管理滚动。适合全屏编辑器或仪表盘。

主屏中终端负责滚动历史；备用屏中程序必须自己处理滚动、可见区域和鼠标滚轮。

```ts
const terminal = new ProcessTerminal();
const tui = new TuiMainScreen(terminal);
tui.addChild(new Text("Hello"));
tui.start();
```

实际 Pi 会添加更多组件、绑定输入和生命周期，并在退出时恢复终端状态。

## TUI 的常用 API

```ts
tui.addChild(component);
tui.removeChild(component);
tui.setFocus(component);
tui.start();
tui.stop();
tui.requestRender();
tui.showOverlay(component, options);
tui.hideOverlay();
```

`setFocus()` 决定没有 Overlay 时谁接收键盘输入。焦点组件可以在 `handleInput` 中解析按键。`showOverlay()` 适合对话框、选择列表和确认窗口，不应该再启动第二个 TUI renderer。

## 输入与按键

键盘输入以原始字符串到达。库提供 `matchesKey(data, "ctrl+c")` 等辅助函数，但 Pi 的键位通常来自可配置的 keybinding 表，而不是散落在业务代码里的硬编码判断。

一个输入事件的路径是：

```mermaid
sequenceDiagram
    participant K as Keyboard
    participant T as TUI
    participant O as Overlay
    participant F as Focused component
    K->>T: raw input bytes
    T->>O: 可见 capturing overlay?
    alt overlay 接收
        O->>O: handleInput
    else 普通组件接收
        T->>F: handleInput
    end
    F-->>T: 状态变化
    T->>T: requestRender
```

粘贴长文本时，终端可能把内容分片送达。TUI 使用 bracketed paste 等方式区分“逐字输入”和“一次粘贴”，避免把粘贴内容中的换行误当成多次提交。

## 焦点与 Overlay

Overlay 显示在现有内容上方，但不替换底层组件。典型用途：

- 确认破坏性操作。
- 选择模型或会话。
- 展示帮助和命令面板。
- 显示扩展提供的表单。

Overlay 可以捕获焦点，也可以设置为不自动聚焦。关闭后焦点应回到之前的组件。这个问题看似 UI 细节，实际会影响输入丢失和快捷键冲突。

### 渲染循环像一条流水线

Agent 事件先更新组件状态 → 组件调用 `invalidate()` → 调度器 `requestRender()` → 渲染器比较上一帧和下一帧 → 只输出变化的行。

焦点决定按键送到哪个组件；Overlay 可以抢走焦点，关闭时必须还给之前的组件，否则会出现“输入被吞掉”。主屏保留历史输出，备用屏退出时恢复原内容，适合全屏交互界面。

扩展应优先用 `ctx.ui`：它知道当前是 interactive、print、JSON 还是 RPC 模式，非交互环境会返回明确拒绝或默认值，也不会再起一个和现有 TUI 抢 stdout 的渲染器。

## Agent 事件如何更新界面

Pi 的 interactive mode 订阅 `AgentSessionEvent`：

```mermaid
flowchart TD
    P["prompt"] --> S["session event stream"]
    S --> MS["message_start"]
    S --> MU["message_update / text_delta"]
    S --> ME["message_end"]
    S --> TE["tool_execution_*"]
    S --> AE["agent_end"]
    S --> AS["agent_settled"]
    MS --> Add["创建消息组件"]
    MU --> Append["追加流式文本"]
    ME --> Final["用权威消息替换临时内容"]
    TE --> ToolUI["显示工具状态和结果"]
    AE --> Status["结束当前 run 状态"]
    AS --> Idle["恢复可输入 / 处理队列"]
```

流式 `text_delta` 只是显示过程，最终应以 `message_end` 的完整消息为准。`agent_end` 不是最终空闲信号，界面要等 `agent_settled` 才恢复普通输入。

## 渲染文本

终端里的文本宽度不等于字符串 `length`。中文、emoji、组合字符和 ANSI 控制码都会让朴素计算出错。Pi TUI 提供：

```text
visibleWidth()
truncateToWidth()
sliceByColumn()
wrapTextWithAnsi()
```

自定义组件应使用这些工具，而不是用 `str.length` 截断。否则会出现边框错位、行溢出和光标跳到错误位置。

## 内置组件

常见组件包括：

```text
Text
TruncatedText
Input
Editor
Markdown
Loader
SelectList
SettingsList
ScrollView
VStack
HStack
Box
Container
Spacer
Image
```

不需要一节内容就实现编辑器或 Markdown 渲染。先组合现有组件，只有当现有组件无法表达交互时才写新组件。

## 扩展与 UI

扩展应该优先使用 `ctx.ui`，例如确认、选择、通知和输入对话框。原因：

- `ctx.ui` 知道当前模式是 interactive、print、JSON 还是 RPC。
- 它能在非交互环境返回明确的拒绝或默认结果。
- 它不会在已有 TUI 上再创建一个竞争渲染器。

```ts
if (ctx.hasUI) {
  const ok = await ctx.ui.confirm("继续？", "这会修改多个文件");
  if (!ok) return;
}
```

不要在扩展中直接写 ANSI 清屏序列，也不要自己读取 stdin。RPC 模式下的 stdin/stdout 是协议通道，写入非协议内容会破坏客户端。

## 常见问题

### 界面闪烁

检查是否有组件每次渲染都返回不同内容，或是否绕过了 `requestRender()` 直接写终端。还要确认没有同时启动两个 renderer。

### 边框错位

通常是没有按终端列宽截断。用 `visibleWidth()` 和 `truncateToWidth()`，不要按 Unicode code point 或字节数计算。

### 输入被吞掉

检查焦点组件、Overlay 是否 capturing，以及输入监听器是否提前 return。终端 raw mode 下 `Ctrl+C` 不一定产生普通 `SIGINT`，要由应用显式处理。

### 退出后终端状态异常

必须调用 `tui.stop()`，恢复 raw mode、光标、备用屏和粘贴模式。异常路径也要用 `try/finally` 清理。

## 自测与练习

1. 解释 `render(width)` 与 `requestRender()` 的区别。
2. 为什么 `TuiMainScreen` 不需要自己维护完整滚动历史？
3. 编写一个只显示两行文本的组件，保证每行不超过 `width`。
4. 在 Agent 流式文本更新时，为什么不能直接把每个 delta 当成最终消息保存？
5. 为什么扩展在 RPC 模式下不应直接打印到 stdout？

6. 为什么扩展优先用 `ctx.ui`，而不是自己开一个渲染器？
7. Overlay 关闭后为什么要把焦点还给之前的组件？

### 参考答案

::: details 第 1 题 · render 与 requestRender
`render(width)` 是一次**查询**：根据组件当前状态和可用列宽，返回若干行字符串，每行可见宽度不得超过 `width`。它由渲染管线在需要时调用，应当只读且可缓存，不能在内部再请求渲染。

`requestRender()` 是**通知**：标记需要下一帧重绘，由 TUI 在事件循环里统一调度。在 `render()` 里调用它会造成递归请求、帧停不下来。`invalidate()` 则丢弃组件缓存，让下次 `render()` 重新计算。
:::

::: details 第 2 题 · 主屏为什么不用自己存历史
`TuiMainScreen` 写入终端主缓冲区，也就是普通屏幕，终端本身保留 scrollback 并负责滚动。应用只需给出当前帧的行，用户向上翻页由终端处理，所以不必在内存里维护完整消息历史。

`TuiAltScreen` 相反：它切到备用缓冲区，使用固定 viewport，滚动位置、可见区域和鼠标滚轮都要由程序自己管理。这也是聊天类界面选主屏、全屏编辑器或仪表盘选备用屏的原因。
:::

::: details 第 3 题 · 两行文本组件
关键是按可见宽度截断，而不是 `str.length`：

```ts
class TwoLines implements Component {
  render(width: number): readonly string[] {
    return ["第一行", "第二行"].map((line) => truncateToWidth(line, width));
  }
  invalidate(): void {}
}
```

中文是宽字符，一个汉字占两列，用 `length` 判断会算少；需要补齐边框时再用 `visibleWidth()` 算真实列数。多行内容应保证每行都 ≤ `width`，否则终端会折行，光标位置随之错位。
:::

::: details 第 4 题 · delta 不能当最终消息
`text_delta` 是显示过程的增量，可能被拆成很多片，也可能在工具调用、重试时被打断。把它逐条当最终消息保存，transcript 会碎片化，重放、压缩和缓存都难以稳定。

权威数据是 `message_end` 携带的完整消息。界面用 delta 追加临时内容以获得流式效果，收到 `message_end` 后用完整消息替换临时内容；工具状态同理，以 `tool_execution_end` 的结果为准。
:::

::: details 第 5 题 · RPC 下 stdout 是协议通道
RPC 模式用严格 JSONL 通信：stdout 只承载 response、session event 和扩展 UI record，客户端按换行切分解析。扩展直接打印一行普通文本，就会破坏 framing，让客户端把日志当成协议记录而解析失败。

日志应写 stderr。交互应使用 `ctx.ui`：它知道当前是 interactive、print、JSON 还是 RPC，在非交互环境返回明确的拒绝或默认值，也不会启动第二个渲染器或抢读 stdin。
:::


::: details 第 6 题 · 模式感知与单一渲染器

自己写终端渲染容易和 Pi 的 TUI 争抢 stdout，也会在 print/JSON/RPC 模式下把协议输出弄脏。`ctx.ui` 能按模式选择弹窗或直接返回默认值。

`ctx.hasUI` 用来判断当前是否真的有可交互界面，这是扩展安全降级的前提。

:::

::: details 第 7 题 · 焦点丢了，按键就没人接

Overlay 拿走焦点后，底层 Editor 不再接收按键。若不归还，用户会以为输入框坏了——键盘事件仍在发生，只是送到了已经不显示的组件。

这也是“输入被吞掉”类问题的常见根因。

:::


## 下一章

下一章比较 SDK、RPC、JSON 和 print 四种集成方式，重点是进程边界、协议 framing 与“何时算真正完成”。
