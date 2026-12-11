---
title: "第 88 章 实战：写一个 JSONL CLI Agent"
description: "RPC 和 SSE 听起来复杂，本质都可以先落到 JSONL：stdin 输入命令，stdout 输出事件。本章从零写一个最小 CLI Agent：读取每行 JSON 命令；维护一个简单 run；生成确定性 fake 事件；…"
---

# 第 88 章 实战：写一个 JSONL CLI Agent

## 本章目标

RPC 和 SSE 听起来复杂，本质都可以先落到 JSONL：stdin 输入命令，stdout 输出事件。本章从零写一个最小 CLI Agent：

- 读取每行 JSON 命令。
- 维护一个简单 run。
- 生成确定性 fake 事件。
- stdout 只输出协议 JSONL。
- stderr 输出诊断日志。
- 支持 `prompt`、`cancel` 和 `shutdown`。

写完你会真正理解 Pi RPC 为什么要求 stdout 干净，以及命令响应为什么不等于工作完成。

## 前置知识

先读第 21、25、37、43、61、69、78 章。需要理解 stdin/stdout、JSONL、Agent Loop、事件流和 run 状态机。

## 关键术语

| 术语 | 含义 |
|---|---|
| 命令帧 | stdin 上一行 JSON 请求 |
| 事件帧 | stdout 上一行 JSON 事件 |
| response 帧 | 对命令的协议回复 |
| protocol stream | 只承载协议的字节流 |
| cancel | 请求停止当前 run |
| shutdown | 关闭进程 |

### JSONL 像对讲机协议

stdin 每行一个命令：`prompt`、`cancel`、`shutdown`；stdout 每行一个协议帧：response 或 event；stderr 只放诊断日志。

response 的 `ok: true` 只表示命令被接受，`status: queued` 意味着工作还没开始；真正的完成信号是事件流里的 `agent_settled`。

## 协议设计

先定义三条命令：

```json
{"id":1,"type":"prompt","text":"读取 README.md"}
{"id":2,"type":"cancel"}
{"id":3,"type":"shutdown"}
```

每条命令可以有 `id`。回复要带回相同 `id`：

```json
{"type":"response","id":1,"ok":true,"data":{"runId":"r_1","status":"queued"}}
```

Agent 事件独立发出，不复用命令 response：

```json
{"type":"agent_start","runId":"r_1"}
{"type":"message_update","runId":"r_1","delta":"我"}
{"type":"agent_settled","runId":"r_1"}
```

```mermaid
sequenceDiagram
    participant Client
    participant CLI as JSONL CLI
    participant Agent as Fake Agent

    Client->>CLI: prompt 命令
    CLI-->>Client: response queued
    CLI->>Agent: 启动 run
    Agent-->>CLI: agent_start
    Agent-->>CLI: message_update
    Agent-->>CLI: agent_settled
    CLI-->>Client: 事件帧
```

### 取消要先置标志，再等检查点

`cancel` 把标志置为 true，循环下一次检查时停止；在此之前可能有已排队的 delta、正在执行的工具或清理工作。示例用 `await` 串行执行 run，让归属判断更简单。

每个事件带 `runId` 才能归属到具体运行；`sequence` 递增让客户端发现丢帧。严格实现要在清理完成后再发终态，否则只等 `settled` 的客户端会挂起。

## 文件结构

```text
jsonl-agent/
├── package.json
└── main.js
```

`package.json`：

```json
{
  "name": "jsonl-agent-demo",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node main.js"
  }
}
```

## 完整程序

下面的程序没有依赖，也不需要模型 key。

```js
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";

let currentRun;
let shuttingDown = false;

function writeProtocol(record) {
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

function writeLog(message, fields = {}) {
  process.stderr.write(
    `${JSON.stringify({ time: new Date().toISOString(), message, ...fields })}\n`
  );
}

function respond(id, ok, data) {
  writeProtocol({ type: "response", id, ok, data });
}

async function runPrompt(runId, text) {
  let cancelled = false;

  currentRun = {
    runId,
    cancel() {
      cancelled = true;
    }
  };

  writeProtocol({ type: "agent_start", runId });

  const steps = [
    "收到 ",
    text,
    "。",
    "这是一个 fake agent。"
  ];

  for (const delta of steps) {
    if (cancelled) {
      writeProtocol({ type: "agent_aborted", runId });
      currentRun = undefined;
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 30));
    writeProtocol({ type: "message_update", runId, delta });
  }

  writeProtocol({ type: "agent_settled", runId });
  currentRun = undefined;
}

async function handleCommand(line) {
  let command;

  try {
    command = JSON.parse(line);
  } catch {
    writeLog("invalid JSON command");
    return;
  }

  if (command.type === "prompt") {
    if (typeof command.text !== "string") {
      respond(command.id, false, { error: "text must be a string" });
      return;
    }

    const runId = `r_${randomUUID()}`;
    respond(command.id, true, { runId, status: "queued" });
    await runPrompt(runId, command.text);
    return;
  }

  if (command.type === "cancel") {
    const accepted = Boolean(currentRun);
    currentRun?.cancel();
    respond(command.id, true, { accepted });
    return;
  }

  if (command.type === "shutdown") {
    respond(command.id, true, { ok: true });
    shuttingDown = true;
    return;
  }

  respond(command.id, false, { error: `unknown command: ${command.type}` });
}

const lines = createInterface({
  input: process.stdin,
  crlfDelay: Infinity
});

for await (const line of lines) {
  if (!line.trim() || shuttingDown) continue;
  await handleCommand(line);
}
```

## 逐段理解

### 1. stdout 只写协议

```js
function writeProtocol(record) {
  process.stdout.write(`${JSON.stringify(record)}\n`);
}
```

任何普通日志都不能写进 stdout。诊断走 stderr，这就是 Pi RPC 的基本纪律。

### 2. response 只表示接受

```js
respond(command.id, true, { runId, status: "queued" });
await runPrompt(runId, command.text);
```

response 发生在实际执行前。调用方必须继续读取事件，不能看到 `ok: true` 就认为回答完成。

### 3. 事件和响应分开

```js
writeProtocol({ type: "agent_start", runId });
writeProtocol({ type: "message_update", runId, delta });
writeProtocol({ type: "agent_settled", runId });
```

`agent_settled` 才是这个 fake run 的最终空闲边界。

### 4. cancel 设置标志

```js
currentRun.cancel();
```

这个 fake agent 在下一步循环检查 `cancelled`。真实 Agent 应该把 `AbortSignal` 传给 Provider 和工具。

## 运行实验

启动后直接通过管道发送命令：

```bash
printf '%s\n' \
  '{"id":1,"type":"prompt","text":"检查文件"}' \
  '{"id":2,"type":"shutdown"}' \
  | node main.js
```

stdout 输出协议，stderr 输出日志。可以用重定向观察：

```bash
printf '%s\n' \
  '{"id":1,"type":"prompt","text":"检查文件"}' \
  '{"id":2,"type":"shutdown"}' \
  | node main.js 2>/tmp/jsonl-agent.log
```

## 练习

1. 给每个事件增加递增 `sequence`，客户端据此去重。
2. 在 `message_update` 后加入 `tool_execution_start` 和 `tool_execution_end`。
3. 增加校验失败分支，让 `isError: true`，观察事件顺序是否仍然合理。
4. 把 `cancel` 改成使用真正的 `AbortController` 和 `AbortSignal`。
5. 把 fake 文本替换成第 39 章的 fake stream。

## 与 Pi RPC 的边界

本章程序用于理解协议，不是 Pi RPC 替代品。真实 Pi RPC 还包括：

- 完整 session 命令。
- 模型、工具、扩展配置。
- 结构化 extension UI 事件。
- 更复杂的取消和错误处理。
- 内部 `agent_settled` 边界。

阅读真实命令和事件，以 `packages/coding-agent/docs/rpc.md` 和 `rpc-commands.md` 为准。

## 自测

1. 为什么 stdout 不能写普通日志？
2. response 中的 `status: queued` 为什么不是完成？
3. 为什么事件要有 `runId`？
4. cancel 后为什么不应立刻显示 settled？
5. sequence 能解决什么问题？

6. 为什么 stderr 与 stdout 必须分开？
7. 为什么示例串行执行 run，反而更容易讲清归属？


### 参考答案

::: details 第 1 题 · stdout 是协议字节流
stdout 是 protocol stream，客户端按行读取并逐条 `JSON.parse`。普通日志一旦写进去，就会在协议流里插入一行非 JSON 文本，客户端要么解析失败，要么把日志当成事件，导致 response 和 event 错位。

所以本章把输出拆成两个函数：`writeProtocol()` 只走 stdout，`writeLog()` 只走 stderr。这也是 Pi RPC 的基本纪律——诊断可以很多，协议流必须干净。
:::

::: details 第 2 题 · response 只表示命令被接受
代码里 `respond(command.id, true, { runId, status: "queued" })` 发生在 `await runPrompt(...)` 之前，此刻 run 还没有产生任何输出，只是排上了队。

调用方必须继续读事件，直到 `agent_settled` 才算这次工作结束。看到 `ok: true` 就显示“回答完成”，会在真正开始执行前就误报成功；如果 run 随后失败或被 cancel，UI 状态就与实际不一致了。
:::

::: details 第 3 题 · `runId` 用来归属与关联
一个进程会处理多次 `prompt`（本章示例用 `await` 串行执行；即使以后支持并行，归属规则也一样），事件帧本身不带命令 `id`，只有 `runId` 能说明“这条 `message_update` 属于哪一次运行”。

它同时支撑取消与状态查询：`cancel` 要作用在正确的 run 上，客户端也要能判断某个 `agent_settled` 结束的是哪一次工作。没有 `runId`，多 run 时事件只能靠到达顺序猜归属，一乱就无法恢复。
:::

::: details 第 4 题 · cancel 只是请求，不是完成
`cancel` 只把 `cancelled` 置为 true，真正的停止发生在循环下一次检查时；在这之前可能还有已排队的 delta、正在进行的工具调用或清理工作。立刻发 `settled` 会掩盖这些尚未结束的动作。

本章示例在检测到取消后发 `agent_aborted` 并直接返回，没有再发 `agent_settled`；严格实现应在清理完成后再补一个 `agent_settled`（或让客户端明确把 `agent_aborted` 当作本次 run 的终态），否则等着 `settled` 的客户端会一直挂起。真实 Agent 还应把 `AbortSignal` 传给 Provider 和工具，让取消真正传导下去。
:::

::: details 第 5 题 · `sequence` 解决顺序与丢失
给每个事件加递增 `sequence` 后，客户端可以按序号排序、丢弃重复帧，并在发现跳号时判断“中间丢了事件”，从而触发重连或补发。

它解决的是传输层的不确定性：管道、SSE 或代理都可能造成重复、乱序或中断。没有序号，客户端只能相信到达顺序，无法区分“真的只有这些事件”和“少收到了几条”。
:::


::: details 第 6 题 · 两条流的消费者不同

stdout 是机器解析的协议字节流，客户端按行 JSON.parse；stderr 给人看日志。混入一行 `console.log` 就会让协议帧错位。

把输出拆成 `writeProtocol()` 与 `writeLog()`，是 RPC 纪律的最小实现。

:::

::: details 第 7 题 · 少一个维度就少一类 bug

并行 run 时事件交错，必须靠 `runId` 严格归属；串行执行时一次只有一个活跃 run，可以先专注掌握 response/event 分离与取消语义。

理解后再放开并发，才不会被归属问题掩盖协议错误。

:::

## 下一章

第 89 章把这个 CLI Agent 改造成 HTTP + SSE 服务，加入状态查询、取消接口和断线重连。
