---
title: "第 57 章 Extension 扩展系统"
description: "Extension 是 Pi 最重要的可编程边界之一。本章理解：扩展如何加载，运行在哪个进程、拥有什么权限；`ExtensionAPI` 能注册和监听什么；`input`、`before_agent_start`、…"
---

# 第 57 章 Extension 扩展系统

## 本章目标

Extension 是 Pi 最重要的可编程边界之一。本章理解：

- 扩展如何加载，运行在哪个进程、拥有什么权限。
- `ExtensionAPI` 能注册和监听什么。
- `input`、`before_agent_start`、工具执行和 settle 的事件顺序。
- 如何在 `tool_call` 中阻止危险操作。
- 如何保存扩展状态，以及为什么不能依赖内存对象。
- TUI、RPC、print 模式下 UI 能力的差异。
- 扩展为什么必须来自可信来源。

## 前置知识

- 读完第 18、34、43、54 章。
- 能写函数、对象和事件监听器。
- 理解扩展运行在 Pi 进程内，拥有进程权限。

## 关键术语

| 术语 | 含义 |
|---|---|
| Extension factory | 模块默认导出的初始化函数，接收 `ExtensionAPI` |
| lifecycle event | `session_start`、`tool_call`、`agent_settled` 等生命周期钩子 |
| `tool_call` | 工具执行前可阻止或修改参数的事件 |
| `tool_result` | 工具执行后可观察或修改结果的事件 |
| UI context | 只在某些运行模式下可用的交互能力 |
| 状态恢复 | 把扩展状态写入 Session entry，下次启动重建 |

## 源码与文档

```text
packages/coding-agent/src/core/extensions/
packages/coding-agent/docs/extensions.md
packages/coding-agent/examples/extensions/
```

扩展通过 `jiti` 加载，因此 TypeScript 可以直接运行，不要求先编译。

## 最小扩展

```ts
import {
  type ExtensionAPI,
  isToolCallEventType,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (_event, ctx) => {
    ctx.ui.notify("扩展已加载", "info");
  });

  pi.on("tool_call", async (event, ctx) => {
    if (
      isToolCallEventType("bash", event) &&
      event.input.command.includes("rm -rf")
    ) {
      const ok = await ctx.ui.confirm(
        "危险命令",
        `允许执行 ${event.input.command} 吗？`,
      );
      if (!ok) {
        return { block: true, reason: "用户拒绝了命令" };
      }
    }
  });

  pi.registerTool({
    name: "greet",
    label: "Greet",
    description: "按名字向用户问好",
    parameters: Type.Object({
      name: Type.String({ description: "用户名字" }),
    }),
    async execute(_toolCallId, params) {
      return {
        content: [{ type: "text", text: `Hello, ${params.name}!` }],
        details: {},
      };
    },
  });

  pi.registerCommand("hello", {
    description: "输出问候",
    handler: async (args, ctx) => {
      ctx.ui.notify(`Hello ${args || "world"}!`, "info");
    },
  });
}
```

测试：

```bash
pi -e ./my-extension.ts
```

长期使用时放在自动发现位置：

```text
~/.pi/agent/extensions/
.pi/extensions/
```

项目扩展只有 project trust 后加载。

## 扩展能做什么

`pi` 对象支持的能力包括：

- 注册模型可调用的工具。
- 注册 slash command、快捷键和 flag。
- 注册 Provider、虚拟模型或 MCP server。
- 监听 Session、Agent、模型、工具和输入事件。
- 修改上下文、system prompt 或工具结果。
- 阻止工具调用。
- 自定义 Compaction 或 branch summary。
- 自定义消息和工具渲染。
- 使用 `ctx.ui` 与用户交互。
- 通过 `pi.appendEntry()` 持久化扩展状态。
- 通过 `pi.sendMessage()` 或 `pi.sendUserMessage()` 注入消息。

扩展不是“外部插件进程”。它运行在 Pi 进程内，拥有与 Pi 相同的操作系统权限。

## 生命周期

```mermaid
flowchart TD
    Factory["扩展 factory"] --> SessionStart["session_start"]
    SessionStart --> Input["input"]
    Input --> Before["before_agent_start"]
    Before --> AgentStart["agent_start"]
    AgentStart --> TurnStart["turn_start"]
    TurnStart --> Provider["Provider 请求"]
    Provider --> ToolCall["tool_call hooks"]
    ToolCall --> TurnEnd["turn_end"]
    TurnEnd --> More{"还有 turn?"}
    More -->|是| TurnStart
    More -->|否| AgentEnd["agent_end"]
    AgentEnd --> Recover["retry / compaction / queue"]
    Recover -->|有后续| AgentStart
    Recover -->|无后续| BeforeSettle["agent_before_settle"]
    BeforeSettle --> Settled["agent_settled"]
    Settled --> Shutdown["session_shutdown"]
```

重点：

- `agent_end` 后可能还有自动工作。
- `agent_settled` 才是本轮不再自动继续的信号。
- abort 的 run 会跳过 `agent_before_settle`，最终仍到 `agent_settled`。
- 扩展 factory 可能在从未启动 Session 的调用中运行，所以不要把长期后台资源直接放在 factory 里。
- 长期进程、socket、watcher 等应在 `session_start` 启动，并在 `session_shutdown` 清理。

### 扩展像流水线旁的质检员

| 钩子 | 触发时机 | 常见用途 |
|---|---|---|
| `session_start` | 会话建立 | 读取状态、注册命令与工具 |
| `input` | 用户输入进入前 | 改写、拦截或记录输入 |
| `tool_call` | 工具执行前 | 校验参数、阻止危险路径 |
| `tool_result` | 工具执行后 | 记录、脱敏或补充结果 |
| `agent_end` / `agent_settled` | run 结束 / 最终稳定 | 清理、上报、恢复 UI |

扩展不“拥有”Agent Loop，它只是在边界上观察与修改。因此钩子返回值的语义很重要：有些钩子允许改写内容，有些只能观察，还有些可以彻底阻止执行。

## 输入处理顺序

普通用户输入进入 Agent 前大致经过：

```mermaid
flowchart LR
    Raw["原始输入"] --> ExtCmd{"扩展命令?"}
    ExtCmd -->|是| Handler["command handler"]
    ExtCmd -->|否| InputHook["input handlers"]
    InputHook --> Skill["Skill 命令"]
    Skill --> Template["Prompt Template"]
    Template --> Before["before_agent_start"]
    Before --> Agent["Agent run"]
```

扩展命令会先执行，`input` 事件不触发。`input` handler 可以拦截、改写或消费输入。Skill 和模板展开在普通 input handler 之后、Agent 启动之前。

## 工具事件顺序

```mermaid
sequenceDiagram
    participant A as Agent
    participant E as Extension
    participant T as Tool
    A->>A: tool_execution_start
    A->>E: tool_call(event)
    alt 被阻止
        E-->>A: block true
        A->>A: tool_execution_end
    else 允许执行
        E-->>A: 可修改 input
        A->>T: execute()
        T-->>A: result
        A->>E: tool_result(event)
        E-->>A: 可修改 result
        A->>A: tool_execution_end
    end
```

关键事实：

- `tool_call` 在 `tool_execution_start` 和参数校验之后运行。
- 可以修改 `event.input`，修改后的参数不会重新走完整 schema 校验，必须由扩展自己保证安全。
- 返回 `{ block: true, reason?: string }` 可以阻止执行。
- 被阻止的调用不会触发 `tool_result`，但仍会有结束事件。
- `tool_result` 可以替换 content、details、错误状态、usage 等。

### 为什么权限 gate 应拦截 `tool_call`

只在 `tool_result` 检查太晚，命令已经执行。权限 gate 必须在执行前使用 `tool_call`。但要注意：

- 字符串包含检查不是完整 shell 解析。
- 大小写、换行、变量、脚本文件和包装命令都可能绕过简单规则。
- 最好的安全边界仍是操作系统权限、容器或受限账户。

扩展 gate 适合确认和减少意外操作，不能单独承担强隔离。

## 扩展上下文

事件处理函数通常得到 `(event, ctx)`。`ctx` 提供：

- `ctx.ui`：通知、确认、选择、输入、编辑器、自定义组件、状态栏。
- `ctx.mode`：`"tui" | "rpc" | "json" | "print"`。
- `ctx.hasUI`：非交互模式通常为 `false`。
- `ctx.signal`：当前可取消工作的 AbortSignal。
- Session 和工具的只读信息。
- 设置、模型和扩展操作入口。

不要在 `print` 或 `json` 模式里假设 `confirm()` 会弹窗。扩展应先检查 `ctx.hasUI`，或者设计无交互的降级路径。

## 保存状态

扩展不能只把状态放在全局变量里。切换 Session、fork 或恢复后，内存对象可能丢失。

持久化方式：

```ts
pi.appendEntry("todo-state", { items: [] });
```

读取时应从当前 Session 恢复。例如遍历 `ctx.sessionManager.getBranch()`，从后往前找 `entry.type === "custom"` 且 `entry.customType === "todo-state"` 的记录。`custom` entry 不进入模型上下文；如果希望模型看到状态，使用 `custom_message` 或显式发送消息。

```mermaid
flowchart TD
    State["扩展内存状态"] --> Append["pi.appendEntry(custom)"]
    Append --> JSONL["Session JSONL"]
    JSONL --> Reopen["恢复 / fork"]
    Reopen --> Read["读取 custom entry"]
    Read --> State
```

不要把很大的二进制或图片塞进 custom entry。Session 是对话历史，不是对象存储。

## 注入消息

扩展可以用 `pi.sendMessage()` 注入自定义消息，或用 `pi.sendUserMessage()` 发送用户角色消息。常见场景：

- 扩展命令需要启动一次内部任务。
- 后台事件到达时提醒 Agent。
- 自定义工具把外部状态反馈给会话。

注入消息也要考虑：

- 当前是否正在 streaming。
- 消息是否应进入当前分支。
- 是否会触发新的 run。
- 是否需要持久化。
- 是否可能造成无限循环。

不要让每次 `agent_end` 都无条件 `sendUserMessage()`，否则会话可能永远无法 settle。

### ctx 的能力是分模式的

`ctx` 是扩展和宿主之间的桥梁，但不是所有能力在所有模式都可用：

| 能力 | interactive | print / json / rpc |
|---|---|---|
| `ctx.ui` 交互控件 | 可用 | 通常不可用，需要降级 |
| `ctx.mode` | `interactive` 等 | `print`、`json`、`rpc` 等 |
| Session entry / 状态读写 | 可用 | 可用 |

可恢复状态应写入 Session entry（如 `appendCustomEntry`），而不是模块全局变量：进程重启后模块重新加载，变量丢失；Session 文件里的 entry 能随会话恢复。

## 扩展加载与安全

扩展可以：

- 读取提示词和 Session 历史。
- 访问文件。
- 读取环境变量和凭据。
- 启动进程和网络连接。
- 修改工具调用和结果。

因此：

- 只加载可信来源。
- 审查项目 `.pi/extensions/` 和 npm 包扩展。
- 不要因为 project trust 就认为扩展被沙箱限制。
- 需要隔离时使用容器、低权限用户、只读文件系统或远程环境。

## 调试扩展

排查顺序：

1. `pi -e ./path.ts` 是否出现加载错误。
2. factory 是否默认导出函数。
3. 事件名是否拼对。
4. 是否在错误的模式里假设有 UI。
5. handler 是否抛出未捕获错误。
6. 扩展是否被同名工具、命令或 flag 冲突挡住。
7. 项目扩展是否因 trust 未加载。
8. 修改后是否执行 `/reload`。

扩展错误通常应记录到 stderr 或 `ctx.ui.notify()`，而不是悄悄吞掉。

## 常见误解

### 误解一：扩展是独立进程

不是。它与 Pi 同进程，风险更高。

### 误解二：`tool_call` 的 input 修改后会自动安全校验

不会。扩展必须自行检查修改结果。

### 误解三：扩展状态全局变量会跨 Session 保存

不会。需要写入 Session entry。

### 误解四：没有 `ctx.hasUI` 也能弹确认框

不能。非 TUI 模式必须提供降级行为。

## 自测

1. 扩展 factory、`session_start` 和 `session_shutdown` 各适合做什么？
2. `tool_call` 与 `tool_result` 分别能做什么？
3. 为什么修改后的工具参数不会自动重新校验？
4. 扩展如何保存可恢复的状态？
5. `ctx.mode` 有哪几个值？
6. 为什么扩展权限 gate 不能替代沙箱？

7. 为什么扩展状态要写进 Session entry，而不是模块全局变量？
8. RPC 模式下 `ctx.ui` 不可用时，扩展应该怎么降级？

### 参考答案

::: details 第 1 题 · factory 与 Session 生命周期
扩展 factory 是模块默认导出的初始化函数，接收 `ExtensionAPI`，用来注册工具、命令、flag、Provider 和事件监听。它可能在从未启动 Session 的调用中运行，所以不要把长期后台资源放在 factory 里。

`session_start` 适合启动长期进程、socket、watcher，读取恢复状态并向用户提示；`session_shutdown` 负责清理这些资源。这样每个 Session 的生命周期边界清晰，不会因为 factory 提前执行而泄漏句柄。
:::

::: details 第 2 题 · tool_call 与 tool_result
`tool_call` 在 `tool_execution_start` 和参数校验之后、`execute()` 之前运行：可以读取或修改 `event.input`，也可以返回 `{ block: true, reason }` 阻止执行，因此权限 gate 应放在这里。被阻止的调用不会触发 `tool_result`，但仍会有结束事件。

`tool_result` 在工具执行之后运行，可以观察或替换 `content`、`details`、错误状态、usage 等。它只能事后修正结果，不能阻止已经发生的副作用。
:::

::: details 第 3 题 · 修改参数为何不重校验
因为 `tool_call` 本身就在 schema 校验之后触发。扩展对 `event.input` 的修改发生在校验完成之后，Pi 不会为这份新参数重新跑完整校验，否则等于在校验后又开一个入口。

这意味着修改后的参数可能缺字段、类型不符或语义危险，必须由扩展自己保证安全。也正因如此，能阻止就应在 `tool_call` 里阻止，而不是先放过去再在 `tool_result` 里补救。
:::

::: details 第 4 题 · 用 custom entry 保存状态
把状态写成 Session entry：`pi.appendEntry("todo-state", { items: [] })` 会把它追加进当前 Session 的 JSONL，切换 Session、fork 或恢复后仍然存在。

恢复时不要读全局变量，而应从当前 Session 读回，例如遍历 `ctx.sessionManager.getBranch()`，从后往前找 `entry.type === "custom"` 且 `entry.customType === "todo-state"` 的记录。`custom` entry 不进入模型上下文；若希望模型看到状态，应使用 `custom_message` 或显式发送消息。Session 不是对象存储，不要塞入大二进制。
:::

::: details 第 5 题 · ctx.mode 的四种取值
`ctx.mode` 的取值是 `"tui" | "rpc" | "json" | "print"`；`ctx.hasUI` 在非交互模式通常为 `false`。

扩展不能只看“有没有终端”就假设能交互：`print` 和 `json` 里 `confirm()` 不会弹窗。应先检查 `ctx.hasUI`，或设计无交互的降级路径，例如直接拒绝危险操作并通过日志或 `notify` 记录原因。
:::

::: details 第 6 题 · gate 不能替代沙箱
因为扩展与 Pi 同进程，拥有相同的操作系统权限：能读提示词和 Session 历史、访问文件、读环境变量和凭据、启动进程与网络连接、修改工具调用和结果。

`tool_call` 里的字符串包含检查也不是完整 shell 解析，大小写、换行、变量展开、脚本文件和包装命令都可能绕过。扩展 gate 适合确认和减少意外操作，真正的隔离仍要靠容器、受限账户、只读文件系统或远程执行环境。
:::


::: details 第 7 题 · 模块变量活不过一次进程重启

扩展模块在每次启动时重新执行，模块级变量只存在于当前进程。会话文件则会持久化，并随分支、恢复一起重建。

把状态写进 `custom` entry，启动时在 `session_start` 读回来，才能实现“扩展重启后仍记得之前做到哪”。

:::

::: details 第 8 题 · 用协议消息或日志代替界面

RPC 客户端没有 TUI 控件，调用 `ctx.ui` 会失败或没有任何效果。降级做法是通过 RPC 事件通知客户端、写 stderr 日志，或把结果放进工具返回内容。

设计扩展时先判断 `ctx.hasUI`/`ctx.mode`，再决定是否创建交互控件，这样同一份扩展能在终端与编辑器里共用。

:::


## 练习

1. 写一个最小扩展，在 `session_start` 打印当前模式。
2. 注册一个只读工具，再注册一个命令，比较二者的调用入口。
3. 在 `tool_call` 中阻止访问某个路径，记录阻止原因。
4. 用 `appendCustomEntry` 保存状态，重启后从 `session_start` 恢复。
5. 在 RPC 模式下尝试使用 `ctx.ui`，设计一个无 UI 的降级路径。

## 下一章

下一章看 MCP：Pi 如何连接外部工具服务器，如何命名工具、控制暴露方式，并把远程调用接回同一套工具执行管线。
