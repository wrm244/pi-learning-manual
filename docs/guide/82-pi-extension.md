---
title: "第 82 章 写一个 Pi Extension"
description: "第 57 章解释了扩展系统有哪些能力，本章把重点放在“自己写一个能运行的扩展”：从最小 factory 开始，注册一个工具和一个命令；区分扩展 factory 与 Session 生命周期；在 `tool_call` 中阻止危险命令，…"
---

# 第 82 章 写一个 Pi Extension

## 本章目标

第 57 章解释了扩展系统有哪些能力，本章把重点放在“自己写一个能运行的扩展”：

- 从最小 factory 开始，注册一个工具和一个命令。
- 区分扩展 factory 与 Session 生命周期。
- 在 `tool_call` 中阻止危险命令，并为非交互模式设计 fail-closed 行为。
- 用 `pi.appendEntry()` 保存可恢复状态。
- 用 `tool_result` 修正或补充工具结果。
- 理解扩展错误、加载失败和 project trust 的边界。

本章示例只读取本地文本，不访问网络，也不要求模型凭证。真正让模型调用工具时，可以用你已有的 Provider；没有凭证时，先验证扩展是否能加载、命令是否能执行。

### 三个对象像剧组，不像同一份简历

扩展 factory 在加载时执行，只负责注册工具、命令和事件处理函数；`session_start` 在 Session 创建、恢复、fork、reload 时触发，建立与会话绑定的资源；`session_shutdown` 在退出、reload、切换 Session 时成对释放。

factory 可能在“从未真正启动 Session”的调用里运行。定时器、socket、watcher、子进程放进 factory，就会泄漏在没有 Session 的进程中。

## 先分清三个对象

写扩展前先分清三个对象，否则很容易把初始化、生命周期和状态放错位置。

| 对象 | 出现时机 | 适合做什么 |
|---|---|---|
| 扩展 factory | 扩展被加载时 | 注册工具、命令、事件处理函数 |
| `session_start` | Session 创建、恢复、fork、reload | 建立与当前 Session 绑定的资源 |
| `session_shutdown` | 退出、reload、切换 Session | 清理定时器、socket、watcher、子进程 |

factory 可能在“从未真正启动 Session”的调用中运行。因此不要在 factory 里启动长期进程、监听端口或创建文件 watcher。把长期资源放到 `session_start`，并在 `session_shutdown` 清理。

```mermaid
flowchart TD
    Load["加载扩展文件"] --> Factory["执行 default factory"]
    Factory --> Register["注册 tool / command / hooks"]
    Register --> Start["session_start"]
    Start --> Active["Session 运行中"]
    Active --> Shutdown["session_shutdown"]
    Shutdown --> Cleanup["释放资源"]
    Active --> Reload["reload / 切换 Session"]
    Reload --> Shutdown
    Shutdown --> Start
```

这张图说明：注册发生在 factory，资源生命周期绑定在 Session，二者不要混在一起。

## 最小可运行扩展

在临时目录创建 `hello-extension.ts`：

```ts
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const greetTool = defineTool({
  name: "greet",
  label: "Greet",
  description: "Greet a person by name.",
  promptSnippet: "greet: greet a person by name",
  parameters: Type.Object({
    name: Type.String({ description: "Name to greet" }),
  }),

  async execute(_toolCallId, params) {
    return {
      content: [{ type: "text", text: `Hello, ${params.name}!` }],
      details: { greeted: params.name },
    };
  },
});

export default function (pi: ExtensionAPI) {
  pi.registerTool(greetTool);

  pi.registerCommand("hello", {
    description: "Print a greeting",
    handler: async (args, ctx) => {
      ctx.ui.notify(`Hello ${args || "world"}!`, "info");
    },
  });
}
```

运行：

```bash
pi -e ./hello-extension.ts
```

进入交互界面后：

1. 输入 `/hello`，验证命令被注册。
2. 输入 `/hello Ada`，验证命令参数。
3. 让模型调用 `greet`，例如输入 `Use greet to say hello to Ada.`

模型是否调用工具由模型决定。工具注册成功只代表它出现在工具集合里，不代表模型一定会选择它。

## 扩展放在哪里

两种加载方式：

```text
pi -e ./path/to/extension.ts     临时加载
~/.pi/agent/extensions/          全局自动发现
.pi/extensions/                  项目自动发现
```

项目扩展只有在 project trust 后才加载。project trust 决定“是否读取项目设置和扩展”，不是安全沙箱。扩展仍然运行在 Pi 进程内，拥有 Pi 进程的操作系统权限。

### 事件顺序决定检查时机

`tool_call` 在 `execute()` 之前，可以 `{ block: true, reason }` 拦下调用或改写 `event.input`；`tool_result` 在执行之后，可替换 `content`、`details`、`isError`。权限检查必须在前者，后者挡不住已经发生的副作用。

被拦下的调用不会触发 `tool_result`，但仍会触发 `tool_execution_end`；`execute()` 抛错会变成 `isError: true` 的 toolResult，不会让进程崩溃。非交互模式没有 UI 可确认时，应默认 fail-closed。

## 生命周期事件

```ts
export default function (pi: ExtensionAPI) {
  let timer: NodeJS.Timeout | undefined;

  pi.on("session_start", async (event, ctx) => {
    if (event.reason === "startup") {
      ctx.ui.notify("扩展已启动", "info");
    }

    timer = setInterval(() => {
      ctx.ui.setStatus("my-extension", "alive");
    }, 5_000);
  });

  pi.on("session_shutdown", async () => {
    if (timer) {
      clearInterval(timer);
      timer = undefined;
    }
  });
}
```

`session_start.reason` 可能是：

```text
startup | reload | new | resume | fork
```

`session_shutdown.reason` 可能是：

```text
quit | reload | new | resume | fork
```

不要把 `session_start` 当成“进程只启动一次”。reload、new、resume、fork 都会再次触发。初始化逻辑必须可重复执行，清理逻辑必须成对出现。

## 权限 gate：在执行前拦截

只在 `tool_result` 检查太晚，因为命令已经执行。危险操作必须在 `tool_call` 中拦截。

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  const dangerousPatterns = [
    /\brm\s+(-rf?|--recursive)/i,
    /\bsudo\b/i,
    /\b(chmod|chown)\b.*777/i,
  ];

  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName !== "bash") return undefined;

    const command = event.input.command as string;
    const dangerous = dangerousPatterns.some((pattern) => pattern.test(command));
    if (!dangerous) return undefined;

    if (!ctx.hasUI) {
      return {
        block: true,
        reason: "Dangerous command blocked (no UI for confirmation)",
      };
    }

    const choice = await ctx.ui.select(
      `Dangerous command:\n\n  ${command}\n\nAllow?`,
      ["Yes", "No"],
    );

    if (choice !== "Yes") {
      return { block: true, reason: "Blocked by user" };
    }

    return undefined;
  });
}
```

决策流程：

```mermaid
flowchart TD
    Call["tool_call<br/>bash"] --> Match{"命中危险模式?"}
    Match -->|否| Allow["允许执行"]
    Match -->|是| UI{"ctx.hasUI?"}
    UI -->|否| Block["block: true<br/>fail-closed"]
    UI -->|是| Ask["ctx.ui.select"]
    Ask -->|Yes| Allow
    Ask -->|No / 取消| Block
```

这张图说明：没有 UI 时必须默认拒绝，而不是默认放行。

### 为什么字符串匹配不是安全边界

正则只能减少明显误操作，不能承担强安全边界。以下都可能绕过简单规则：

- 换行、引号、变量展开和命令组合。
- 脚本文件内部的危险命令。
- 包装命令、别名和解释器。
- 大小写、路径和参数顺序变化。
- 通过其他工具间接执行命令。

真正的隔离需要容器、低权限账户、只读文件系统、受限网络或远程执行环境。扩展 gate 是“确认层”，不是“沙箱层”。

## 修改工具参数与结果

`tool_call` 可以修改 `event.input`，但修改后不会重新走完整 schema 校验。扩展必须自己保证修改结果仍然合法、安全。

```ts
pi.on("tool_call", async (event) => {
  if (event.toolName !== "read") return undefined;

  const path = event.input.path;
  if (typeof path === "string" && path.startsWith("/")) {
    event.input.path = path.slice(1);
  }

  return undefined;
});
```

`tool_result` 发生在工具执行之后，可以替换内容、详情、错误状态和 usage：

```ts
pi.on("tool_result", async (event) => {
  if (event.toolName !== "read") return undefined;

  return {
    content: [
      ...event.content,
      { type: "text", text: "\n[result reviewed by extension]" },
    ],
  };
});
```

注意：

- `tool_result` 不能撤销已经发生的副作用。
- 被 `tool_call` 阻止的调用不会触发 `tool_result`，但仍会触发 `tool_execution_end`。
- 工具 `execute()` 抛错会变成 `isError: true` 的 tool result，不会让整个进程崩溃。

## 保存扩展状态

扩展不能只把状态放在模块级变量里。reload、new、resume、fork 都可能让内存状态丢失，或者把旧状态带到新 Session。

正确写入方式：

```ts
pi.appendEntry("todo-state", {
  items: ["read README.md"],
});
```

`appendEntry(customType, data)` 会追加一个 `custom` entry。`custom` entry 不进入模型上下文，适合保存 UI 状态、审计记录和扩展内部数据。

从当前分支恢复：

```ts
function loadTodoState(ctx: ExtensionContext): string[] {
  const entries = ctx.sessionManager.getBranch();

  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.type === "custom" && entry.customType === "todo-state") {
      return (entry.data as { items?: string[] } | undefined)?.items ?? [];
    }
  }

  return [];
}
```

恢复流程：

```mermaid
sequenceDiagram
    participant E as Extension
    participant S as SessionManager
    participant F as Session JSONL
    E->>S: appendEntry("todo-state", data)
    S->>F: 追加 custom entry
    Note over E,F: reload / resume / fork
    E->>S: getBranch()
    S->>F: 读取当前分支
    S-->>E: entries
    E->>E: 从后往前找最后一个 todo-state
```

为什么从后往前找：同一个 `customType` 可能被写入多次，最后一次才是当前状态。

不要把大图片、大二进制或完整文件塞进 custom entry。Session 是对话历史，不是对象存储。

## 注入消息

扩展可以发送自定义消息或用户消息：

```ts
pi.sendMessage(
  {
    customType: "build-status",
    content: "Build finished successfully.",
    display: true,
  },
  { triggerTurn: true, deliverAs: "followUp" },
);
```

```ts
pi.sendUserMessage("Please summarize the latest build output.", {
  deliverAs: "followUp",
});
```

使用前先判断 `ctx.isIdle()` 和 `ctx.hasPendingMessages()`。不要每次 `agent_end` 都无条件注入消息，否则会话可能永远无法进入 `agent_settled`。

## 扩展错误处理

扩展 handler 抛出的异常可能让当前操作失败。推荐策略：

1. 可恢复错误：记录到 `ctx.ui.notify(..., "error")` 或 stderr，然后返回 `undefined`。
2. 必须阻止的操作：返回 `{ block: true, reason }`。
3. 初始化失败：让错误显式抛出，避免扩展处于半初始化状态。
4. 清理逻辑：放在 `finally` 或 `session_shutdown`，不要在多个分支重复。

不要静默吞掉错误。用户需要知道扩展没有生效，而不是误以为安全检查已经运行。

## 调试扩展

按顺序检查：

1. `pi -e ./extension.ts` 是否报告语法或加载错误。
2. 是否使用 `export default function`。
3. 事件名是否拼写正确。
4. 在 `print`、`json` 模式里是否错误依赖 `ctx.ui.confirm()`。
5. 修改后是否执行 `/reload`。
6. 项目扩展是否因为 trust 未加载。
7. 工具名、命令名是否与已有注册冲突。

## 练习

### 练习一：只读审计

给 `bash` 增加审计记录：

- 每次 `tool_call` 追加一个 `bash-audit` custom entry。
- 记录命令、时间、Session ID。
- 不修改命令，也不阻止命令。
- 用 `/audit` 命令读出当前分支最近 10 条记录。

验收标准：reload 后仍能读出记录；切换分支后只看到当前分支的记录。

### 练习二：失败关闭

写一个 `write` 工具 gate：

- 只允许写入当前工作目录内的相对路径。
- `ctx.hasUI` 为 false 时，拒绝所有绝对路径和 `..` 路径。
- 有 UI 时要求确认。

验收标准：拒绝原因清晰；不依赖字符串拼接猜测路径，使用 `node:path` 的 `resolve()` 和 `relative()`。

### 练习三：结果截断

写一个 `tool_result` handler：

- 当文本超过 8 KB 时，只保留开头和结尾。
- 在结果中注明被截断。
- 不修改 `isError`。

验收标准：模型看到的是截断后的文本；原始结果仍可在 Session 文件中找到。

## 自测

1. 为什么长期资源要放在 `session_start`，不能放在 factory？
2. `tool_call` 和 `tool_result` 的时间顺序是什么？
3. 为什么修改 `event.input` 后要由扩展自己保证安全？
4. `pi.appendEntry("name", data)` 写入的是什么 entry？是否进入模型上下文？
5. 非交互模式为什么必须 fail-closed？
6. project trust 能替代沙箱吗？

7. 为什么 `session_start` 不是“整个进程只执行一次”？
8. 为什么 `pi.appendEntry()` 适合保存扩展状态？

### 参考答案

::: details 第 1 题 · 长期资源的生命周期
factory 在扩展被加载时执行，可能出现在“从未真正启动 Session”的调用里，例如只做加载检查的进程；`session_start` 在 Session 创建、恢复、fork、reload 时触发，`session_shutdown` 在退出、reload、切换 Session 时触发。

如果把定时器、socket、文件 watcher、子进程或监听端口放在 factory，它们会在没有 Session 的进程里泄漏，也没有对应的清理时机；放到 `session_start` 并在 `session_shutdown` 里成对释放，保证资源跟着 Session 生命周期走。还要注意 `session_start` 不是“进程只启动一次”：reload、new、resume、fork 都会再次触发，初始化必须可重复执行。
:::

::: details 第 2 题 · tool_call 与 tool_result 的顺序
`tool_call` 先触发，发生在 `execute()` 之前，可以返回 `{ block: true, reason }` 阻止执行，也可以修改 `event.input`；`tool_result` 在工具执行之后触发，可以替换 `content`、`details`、`isError` 和 usage。

这个顺序决定了权限检查必须放在 `tool_call`：等到 `tool_result` 再检查已经太晚，命令或写操作已经发生，副作用无法撤销。另有两个例外要记住：被 `tool_call` 阻止的调用不会触发 `tool_result`，但仍会触发 `tool_execution_end`；`execute()` 抛错会变成 `isError: true` 的 toolResult，不会让进程崩溃。
:::

::: details 第 3 题 · 修改输入后的校验责任
`event.input` 修改后不会重新走完整 schema 校验：Pi 只对模型原始给出、通过原 schema 的参数做过校验，扩展替换或注入的字段可能类型不对、路径越界，运行时不会替你兜住。

所以扩展必须自己保证改完仍然合法且安全：用 `node:path` 的 `resolve()` 与 `relative()` 判断路径是否仍落在工作目录内，而不是靠字符串前缀猜测；保持字段类型不变；不确定时宁可直接返回 `{ block: true, reason }`，不要把风险交给下游工具。
:::

::: details 第 4 题 · custom entry 与上下文
`pi.appendEntry("todo-state", data)` 追加一个 `type: "custom"` 的 entry，带 `customType` 和数据，写入 Session JSONL 的当前分支。`custom` entry 不进入模型上下文，适合保存 UI 状态、审计记录和扩展内部数据。

恢复时用 `ctx.sessionManager.getBranch()` 取当前分支，从后往前找最后一个同 `customType` 的 entry，因为同一类型可能被写入多次，最后一条才是当前状态。不要把大图片、大二进制或完整文件塞进去——Session 是对话历史，不是对象存储。
:::

::: details 第 5 题 · 非交互模式为何 fail-closed
非交互模式（`print`、`json`、SDK、CI）没有 UI，`ctx.hasUI` 为 false，也没有人能回答确认框。此时若默认放行，无人值守环境里的 `rm -rf`、`sudo` 会自动执行，而日志里只留下一次“成功”。

fail-closed 就是命中危险模式后直接返回 `{ block: true, reason: "Dangerous command blocked (no UI for confirmation)" }`，把拒绝原因交给模型和日志。验证方法是故意触发一次，确认没有执行且原因可见。
:::

::: details 第 6 题 · project trust 与沙箱
不能。project trust 只决定“是否读取项目设置和扩展”，目的是防止打开不可信仓库时自动加载其中的扩展；它不是安全沙箱。扩展仍然运行在 Pi 进程内，拥有 Pi 进程的操作系统权限，可以读文件、启动子进程、访问网络。

真正的隔离需要容器、低权限账户、只读文件系统、受限网络或远程执行环境。同理，正则 gate 只是“确认层”，不是“沙箱层”，两者不能互相替代。
:::


::: details 第 7 题 · reload / new / resume / fork 都会再触发

Session 生命周期与进程生命周期不是一回事：一次进程里可能切换多个 Session，reload 也会走一遍 shutdown → start。

所以初始化必须可重复执行，资源必须成对释放；不能在模块顶层用“已经初始化过”的一次性标志跳过。

:::

::: details 第 8 题 · custom entry 可恢复且不污染上下文

`pi.appendEntry(type, data)` 写入当前分支的 `custom` entry，带 `customType`，恢复时可用 `ctx.sessionManager.getBranch()` 从后往前找最后一条同类型记录。

它不进入模型上下文，适合 UI 状态、审计和扩展内部数据；但不要塞大对象——Session JSONL 是对话日志，不是对象存储。

:::


## 下一章

下一章把外部 MCP Server 的工具接入 Agent：连接、发现、命名、schema 规范化、结果转换和输出限制。
