---
title: "第 61 章 RPC、JSON 与 SDK"
description: "同一个 Pi Agent 可以被不同宿主使用。本章比较四种接口：SDK：同进程 TypeScript API；RPC：子进程 JSONL 双向协议；JSON：子进程单向事件流；print：执行一次并输出最终文本；谁能控制 Agent，…"
---

# 第 61 章 RPC、JSON 与 SDK

## 本章目标

同一个 Pi Agent 可以被不同宿主使用。本章比较四种接口：

- SDK：同进程 TypeScript API。
- RPC：子进程 JSONL 双向协议。
- JSON：子进程单向事件流。
- print：执行一次并输出最终文本。

重点不在记命令，而在理解接口边界：

- 谁能控制 Agent，谁只能观察。
- 什么时候算“命令成功”，什么时候算“任务完成”。
- stdout 为什么不能混入日志。
- 为什么长连接必须处理信号、背压和断线。

## 前置知识

建议先读第 16、20、25、27、28、42、54、57 章。尤其是 JSONL、Stream、AbortSignal 和 `agent_settled`。

## 关键术语

| 术语 | 含义 |
|---|---|
| SDK | 在同一进程内直接调用 TypeScript API |
| RPC | 通过 stdin/stdout 交换 JSONL 命令和事件 |
| JSON 模式 | 子进程只输出 JSONL 事件，不接收交互命令 |
| framing | 区分一条条协议记录的边界规则 |
| `disposition` | prompt 命令被接受、排队或处理的结果 |
| settled | 自动重试、压缩和队列都结束后的完成信号 |

## 四种接口的定位

| 接口 | 进程边界 | 控制方式 | 适用场景 |
|---|---|---|---|
| SDK | 同进程 | TypeScript 方法与事件 | Node.js/Bun 深度集成 |
| RPC | 子进程 | JSONL 命令、响应、事件 | 其他语言、IDE、隔离 |
| JSON | 子进程 | 只输出 JSONL 事件 | 简单自动化和日志消费 |
| print | 子进程 | 一次运行后输出文本 | shell 脚本 |

```mermaid
flowchart TD
    Host["宿主程序"] --> SDK["SDK 同进程"]
    Host --> RPC["RPC 子进程"]
    Host --> JSON["JSON 子进程"]
    Host --> Print["print 子进程"]
    SDK --> S1["AgentSession"]
    RPC --> S2["AgentSession"]
    JSON --> S2
    Print --> S2
```

### 四种接口像四种点餐方式

| 接口 | 宿主关系 | 数据流 | 适合 |
|---|---|---|---|
| SDK | 同进程 TypeScript 调用 | 直接函数调用与事件订阅 | 嵌入自己的 Node 程序 |
| RPC | 长期运行的子进程 | stdin/stdout 双向 JSONL | 编辑器、GUI 等长期宿主 |
| JSON | 子进程 | 单向事件流输出 | 只需要收集结果的脚本 |
| print | 子进程，一次性 | 最终文本写到 stdout | CI、管道、简单脚本 |

控制力从左到右递减，隔离性递增。SDK 能直接改 Agent 状态；RPC 只能按协议发消息；print 只能拿到最终结果。

## 模式选择

Pi CLI 的模式由参数和终端状态决定：

```ts
if (parsed.mode === "rpc") return "rpc";
if (parsed.mode === "json") return "json";
if (parsed.print || !stdinIsTTY || !stdoutIsTTY) return "print";
return "interactive";
```

因此重定向输入输出时，Pi 可能自动进入 print，而不是 TUI。脚本中若需要特定模式，应显式传 `--mode`。

## SDK：同进程嵌入

最小示例：

```ts
import { createAgentSession } from "@earendil-works/pi-coding-agent";

const { session } = await createAgentSession();

try {
  await session.prompt("What files are in the current directory?");
  console.log(session.getLastAssistantText());
} finally {
  session.dispose();
}
```

`createAgentSession()` 默认使用工作目录、持久化 Session、文件 Settings、资源发现和默认工具。它返回 `session`、扩展加载结果，必要时还有模型回退提示。

SDK 的生命周期：

```mermaid
sequenceDiagram
    participant H as Host
    participant F as createAgentSession
    participant S as AgentSession
    participant A as Agent
    H->>F: options
    F->>S: 创建 Session / 资源 / 工具
    F-->>H: session
    H->>S: subscribe(listener)
    H->>S: prompt(text)
    S->>A: run + tools + retries
    A-->>S: events
    S-->>H: events
    S-->>H: prompt resolve
    H->>S: dispose()
```

订阅事件必须在 `prompt()` 前完成，否则可能错过运行开始或极快返回的文本。

```ts
const unsubscribe = session.subscribe((event) => {
  if (
    event.type === "message_update" &&
    event.assistantMessageEvent.type === "text_delta"
  ) {
    process.stdout.write(event.assistantMessageEvent.delta);
  }
});

try {
  await session.prompt("解释这个仓库");
} finally {
  unsubscribe();
}
```

`prompt()` 正常 resolve 表示这次运行已经结束，包括自动重试。它不表示整个 Session 再也不会自动工作；宿主若需要“没有后续工作”的信号，仍应认 `agent_settled`。

### SessionManager 是上下文权威

不要直接改 `session.agent.state.messages` 来“导入历史”。持久化上下文由 `SessionManager` 管理，包括 active leaf、branch 和 compaction。宿主想用内存 Session：

```ts
import { createAgentSession, SessionManager } from "@earendil-works/pi-coding-agent";

const { session } = await createAgentSession({
  sessionManager: SessionManager.inMemory(),
});
```

`AgentSessionRuntime` 可以在不退出进程的情况下创建、切换和 fork Session。替换后旧的事件订阅仍属于旧 `AgentSession`，必须重新绑定。

### SDK 不自动加载全部扩展

CLI 默认加载 codemode、tool search 和 MCP。SDK 不会自动这样做。需要这些能力时，通过 `DefaultResourceLoader` 的扩展工厂加入，并在 MCP 场景调用 `session.bindExtensions()`。

## RPC：长期子进程协议

启动：

```bash
pi --mode rpc --no-session
```

RPC 使用严格 JSONL：

- stdin：客户端发送命令。
- stdout：Pi 发送 response、session event 和 extension UI record。
- stderr：诊断和日志。
- stdout 只用于协议，任何普通打印都会污染流。

每条记录是一个完整 JSON 对象，以 LF 结尾。读端按 LF 切分，可以容忍行尾 `\r`。不要使用会把 `U+2028`、`U+2029` 当行分隔符的通用 line reader；Node `readline` 就属于这种风险。

```mermaid
sequenceDiagram
    participant C as Client
    participant P as Pi RPC
    C->>P: {"id":"req-1","type":"prompt",...}
    P-->>C: {"id":"req-1","type":"response",...}
    P-->>C: message_start
    P-->>C: message_update(text_delta)
    P-->>C: tool_execution_start
    P-->>C: tool_execution_end
    P-->>C: message_end
    P-->>C: agent_end
    P-->>C: agent_settled
```

命令可以带字符串 `id`，response 会回传相同 `id`。命令处理是异步的，客户端必须按 ID 关联，而不能假设响应顺序与请求顺序一致。

### prompt response 不等于完成

```json
{"id":"req-2","type":"prompt","message":"审查仓库"}
{"id":"req-2","type":"response","command":"prompt","success":true,"data":{"disposition":"started"}}
```

`disposition` 可能是 `handled`、`queued` 或 `started`。收到 response 后要继续读事件流，直到 `agent_settled`。如果 `handled` 表示扩展消费了输入，不应等待一个根本不存在的 run。

先订阅事件再发 prompt，否则很短的回复可能在监听器安装前就结束。仓库提供的 `RpcClient.promptAndWait()` 会处理这个顺序。

### 扩展 UI

扩展对话框通过扩展 UI record 与客户端交互。`extension_ui_response` 使用原请求的 ID，不产生普通 command response。客户端不支持某类交互时，要明确返回拒绝或取消，不能静默丢弃。

### 关闭

关闭 stdin 会请求有序退出。Pi 会释放当前 runtime，等待 pending work 完成。SIGTERM 和 SIGHUP 也可以触发有序关闭；第二次信号会立即退出。

客户端应给进程时间退出，再考虑强制终止，并始终处理子进程启动失败、意外退出和超时。

## JSON：单向事件流

JSON 模式适合只想观察一次运行的脚本：

```bash
pi --mode json --print "总结 README"
```

它输出 JSONL 事件，而不是等待客户端发命令。用法与 RPC 最大的区别是控制方向：

```mermaid
flowchart LR
    A["RPC client"] -->|"commands"| B["Pi"]
    B -->|"responses + events"| A
    C["JSON consumer"] -->|"启动参数"| D["Pi"]
    D -->|"events only"| C
```

JSON 流中的 `message_update` 和 `tool_execution_*` 可以用于日志或自定义前端。仍然要用 `message_end` 的完整消息作为最终数据，不要从 delta 自己拼接出权威消息。

## print：最简单的一次性接口

```bash
pi --print "解释 package.json"
```

print 适合 shell 管道和批处理。它不提供交互控制，不适合需要 steering、工具确认或多个连续 prompt 的宿主。

## 错误处理

不同错误出现的位置不同：

- 命令格式错误：立即返回 `success: false`。
- 模型或 Provider 错误：prompt 已接受后，通过消息和事件报告。
- 子进程崩溃：宿主收到退出码和 stderr，需要决定重试或恢复。
- 流消费者停读：stdout 背压可能阻塞 Pi，必须持续读取。

不要在 stderr 上寻找 JSON；也不要把 stdout 上的错误文本当成协议。

### 三个结束信号不要混为一谈

| 信号 | 含义 | 客户端动作 |
|---|---|---|
| `message_end` | 一条消息写完 | 可以渲染这一条，但工作未结束 |
| `agent_end` | 本轮 run 退出 | 仍可能有重试、压缩、下一轮 |
| `agent_settled` | 自动后续全部结束 | 此时才恢复输入/关闭连接 |

如果 prompt 响应里 `disposition: "handled"`，说明这条输入已被处理或拒绝，不应再等一个 run 结束信号。背压靠背压窗口控制，取消则通过协议消息或关闭 stdin 表达；SIGTERM 是最后手段，可能丢掉尚未落盘的收尾工作。

## 背压与取消

RPC 是长连接。客户端写入命令时要遵守 stdin 背压，读取 stdout 时要持续消费。用户取消时，应发送适当的 abort 命令或关闭进程，并区分“取消当前 run”和“销毁整个 Session”。

关闭 stdin 是有序关闭，不代表立刻 kill。若客户端立刻杀掉进程，可能丢失尚未落盘的 Session entry 或清理工作。

## 常见误解

1. “prompt response 成功就是模型回答完成”。它只表示命令被接受、排队或处理。
2. “agent_end 就是可以发下一条了”。自动重试和队列可能还在继续，等 `agent_settled`。
3. “日志可以打到 stdout”。RPC 中 stdout 是协议通道。
4. “SDK 和 CLI 默认加载完全相同的扩展”。SDK 默认不加载 codemode、tool search 和 MCP。
5. “切换 Session 后旧监听器仍然有效”。运行时替换后必须重新订阅。

## 自测与练习

1. 比较 SDK 与 RPC 各自适合的两个场景。
2. 写一个伪代码客户端，发送 prompt、打印 text delta、等待 `agent_settled`。
3. 为什么 prompt response 的 `disposition: "handled"` 不应该继续等待 run？
4. 关闭 stdin 与发送 SIGTERM 分别触发什么行为？
5. 解释 `message_end`、`agent_end`、`agent_settled` 三个信号的区别。

6. 为什么 `disposition: "handled"` 之后不应继续等待 run？
7. RPC 模式下 stdout 多打印一行调试日志会怎样？

### 参考答案

::: details 第 1 题 · SDK 与 RPC 的适用场景
SDK 是同进程 TypeScript API，适合两类场景：自己的 Node.js/Bun 服务里嵌入 Agent，需要自定义 UI 和进程内订阅事件；需要直接操作 `SessionManager`、`AgentSessionRuntime` 做 fork 或切换 Session，避免序列化开销。

RPC 是子进程 JSONL 协议，适合：宿主不是 TypeScript（Python、Go、IDE 插件），以及需要进程隔离——Agent 崩溃或死循环不影响宿主，宿主还能用退出码判断状态并重试。JSON 和 print 只适合单向观察和一次性脚本。
:::

::: details 第 2 题 · 最小 RPC 客户端
先订阅再发命令，按 `id` 关联 response，按事件流判断完成：

```ts
const child = spawn("pi", ["--mode", "rpc", "--no-session"]);
const send = (cmd: object) => child.stdin.write(JSON.stringify(cmd) + "\n");
send({ id: "req-1", type: "prompt", message: "审查仓库" });

for await (const line of splitByLF(child.stdout)) {
  const rec = JSON.parse(line);
  if (rec.type === "response" && rec.id !== "req-1") continue;
  if (rec.type === "message_update" && rec.assistantMessageEvent?.type === "text_delta") {
    process.stdout.write(rec.assistantMessageEvent.delta);
  }
  if (rec.type === "agent_settled") break;
}
```

按 LF 切分，不要用会把 `U+2028`、`U+2029` 当行分隔符的 `readline`；仓库的 `RpcClient.promptAndWait()` 已封装这个顺序。
:::

::: details 第 3 题 · handled 为什么不该再等
`disposition` 描述 prompt 命令的处理结果：`started` 表示已经开始运行，`queued` 表示排在当前工作之后，`handled` 表示输入被扩展消费，根本不会为它启动一次 run。

如果对 `handled` 继续等 `agent_settled`，客户端会一直挂起，直到别的工作碰巧结算，表现为“发送后无响应”。正确做法是看到 `handled` 就结束这次等待，只对 `started` 和 `queued` 继续消费事件。
:::

::: details 第 4 题 · 关 stdin 与 SIGTERM
关闭 stdin 是**有序退出**请求：Pi 释放当前 runtime，等待 pending work 完成再退出，尚未落盘的 Session entry 有机会写完。SIGTERM 和 SIGHUP 也走有序关闭；第二次信号则立即退出。

因此客户端应先关 stdin 并给进程时间，超时后再强制终止。直接 kill 会跳过清理，可能丢失持久化记录；同时要处理子进程启动失败、意外退出和超时这几种路径。
:::

::: details 第 5 题 · 三个完成信号的区别
`message_end` 是**单条消息**完成，携带权威内容、`stopReason` 和 usage，用来替换流式临时内容。

`agent_end` 是当前 run 的循环结束，但自动重试可能马上开启新 run，压缩、steering / follow-up 队列和扩展任务也可能还在跑。

`agent_settled` 表示“不会自动继续当前工作”，是真正的空闲信号。前端要等到它才恢复输入，否则会在重试开始前错误地显示“已完成”。
:::


::: details 第 6 题 · handled 表示不会再启动这一轮

`handled` 意味着输入已经被现有 run 接管，或被立即处理完毕。客户端若继续等待 `agent_settled`，可能永远等不到属于这条输入的结束信号。

相反，`queued` 表示输入已排队，客户端才需要等待后续事件。区分二者是写出不卡死客户端的第一步。

:::

::: details 第 7 题 · stdout 是协议通道

RPC 的 stdout 承载 JSONL 协议帧。任何额外文本都会破坏帧边界，让客户端解析失败；调试信息必须写到 stderr。

这也是 print/json 与 rpc 模式的一个关键差异：前者 stdout 是给人或脚本看的结果，后者 stdout 是机器协议。

:::


## 下一章

下一章进入 `Experimental` 的 Durable：把 Agent 的提交、任务和恢复放到持久化执行模型里。
