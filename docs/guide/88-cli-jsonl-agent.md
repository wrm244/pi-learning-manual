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

## 下一章

第 89 章把这个 CLI Agent 改造成 HTTP + SSE 服务，加入状态查询、取消接口和断线重连。
