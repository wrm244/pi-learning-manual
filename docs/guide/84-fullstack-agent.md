---
title: "第 84 章 最小全栈 Agent 应用"
description: "本章把前面分散的知识串成一个可运行的 Node.js 应用：HTTP API 创建一次 Agent run；SSE 把文本增量、工具开始、工具结束和完成事件推给浏览器；JSONL 追加保存事件，便于重启后读取和审计；示例还需补启动恢复逻辑，…"
---

# 第 84 章 最小全栈 Agent 应用

## 本章目标

本章把前面分散的知识串成一个可运行的 Node.js 应用：

- HTTP API 创建一次 Agent run。
- SSE 把文本增量、工具开始、工具结束和完成事件推给浏览器。
- JSONL 追加保存事件，便于重启后读取和审计；示例还需补启动恢复逻辑，才能让 run API 继续可查询。
- fake model 产生固定工具调用，不依赖付费 Provider。
- 浏览器用 `EventSource` 消费事件并流式渲染。
- 处理重复提交、并发上限、断线、错误和优雅退出。

这不是生产级 Agent 平台，而是一条完整链路的骨架。掌握骨架后，把 fake model 换成 Pi SDK 或真实 Provider，其他部分基本不变。

## 前置知识

建议先读第 16、20、22、25、27、28、41、43、70、72、73 章。至少要知道：

- `async/await` 只表示当前函数等待，不表示整个进程串行。
- HTTP 响应一旦开始发送，就不能再改状态码。
- SSE 是长连接，客户端断开时必须清理订阅。
- JSONL 的每一行必须是完整 JSON。

### 三个边界像接力赛

HTTP API 接请求、返回 `runId`，不执行模型；Runner 在后台跑 Agent Loop；Store 同时承接内存数组与 JSONL 追加；SSE 只把 Store 里的事件推给浏览器。

把模型调用塞进 HTTP 请求，会让长任务撞上代理超时；把事件推送塞进 Runner，会让每个订阅者都触发一次执行。职责分开，替换 Provider 时才只需动 Runner。

## 系统架构

```mermaid
flowchart LR
    Browser["浏览器<br/>EventSource"] -->|POST /api/runs| API["Node HTTP API"]
    API --> Store["Run Store<br/>内存 + JSONL"]
    API --> Runner["Run Runner"]
    Runner --> Fake["fake model"]
    Runner --> Tool["count_lines 工具"]
    Runner --> Store
    Store -->|订阅事件| SSE["GET /api/runs/:id/events"]
    SSE --> Browser
```

三个边界要分清：

1. HTTP API 只负责接收请求和返回 run id。
2. Runner 在后台执行 Agent Loop，不阻塞 HTTP 响应。
3. SSE 只负责把事件从 Store 推给客户端，不执行模型。

### 事件日志是断线恢复的唯一依据

`appendEvent()` 同时更新内存数组、通知 listeners、追加 JSONL：内存给当前订阅者实时增量，文件给重启后的审计与恢复。

`run_end` 是 SSE 里的业务完成信号，不等于 HTTP 响应结束；响应早在创建 run 时就用 `202` 返回了。幂等键只防“重复创建 run”，工具副作用是否幂等是另一回事。

## 事件协议

先定义最小事件集合：

```json
{"type":"run_start","runId":"r1"}
{"type":"text_delta","delta":"I will count "}
{"type":"tool_start","name":"count_lines","args":{"path":"README.md"}}
{"type":"tool_end","name":"count_lines","isError":false}
{"type":"text_delta","delta":"README.md has 120 lines."}
{"type":"run_end","status":"completed"}
```

事件设计原则：

- `type` 是稳定标签，客户端用它分支。
- 每个事件都带 `runId`，便于多路复用和日志排查。
- `text_delta` 只传增量，不传完整文本。
- 工具事件用 `toolCallId` 关联开始和结束。
- 结束事件必须明确 `completed`、`failed` 或 `aborted`。

不要只发 `done` 而不带状态。客户端需要知道是成功、失败还是取消。

## Run 状态机

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running: worker 取到任务
    running --> completed: 正常结束
    running --> failed: 未捕获错误
    running --> aborted: 客户端取消 / 进程退出
    queued --> aborted: 取消排队
    completed --> [*]
    failed --> [*]
    aborted --> [*]
```

状态保存在 Store 中。事件流是状态的“过程记录”，状态是当前快照，两者不能互相替代。

## HTTP 路由

最小路由：

| 方法 | 路径 | 作用 |
|---|---|---|
| `POST` | `/api/runs` | 创建 run |
| `GET` | `/api/runs/:id` | 查询状态 |
| `GET` | `/api/runs/:id/events` | 订阅 SSE |
| `GET` | `/` | 返回前端页面 |

创建请求：

```json
{
  "message": "Count the lines in README.md"
}
```

响应：

```json
{
  "runId": "b7c2...",
  "status": "queued"
}
```

## 最小服务器

创建 `server.mjs`：

```js
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const PORT = Number(process.env.PORT ?? 3000);
const DATA_DIR = join(process.cwd(), ".agent-data");
const MAX_ACTIVE_RUNS = 4;

const runs = new Map();
const idempotency = new Map();
let activeRuns = 0;

await mkdir(DATA_DIR, { recursive: true });

function runFile(runId) {
  return join(DATA_DIR, `${runId}.jsonl`);
}

async function appendEvent(runId, event) {
  const record = { ...event, runId, at: new Date().toISOString() };
  const run = runs.get(runId);
  if (run) {
    run.events.push(record);
    for (const listener of run.listeners) listener(record);
  }
  await appendFile(runFile(runId), `${JSON.stringify(record)}\n`, "utf8");
}

function createRun() {
  const runId = randomUUID();
  const run = {
    id: runId,
    status: "queued",
    events: [],
    listeners: new Set(),
    controller: new AbortController(),
    createdAt: Date.now(),
  };
  runs.set(runId, run);
  return run;
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(new Error(`invalid JSON: ${error.message}`));
      }
    });

    req.on("error", reject);
  });
}
```

### fake model

```js
function fakeModel(message) {
  if (message.toLowerCase().includes("count")) {
    return {
      kind: "tool_call",
      toolCallId: "call-1",
      name: "count_lines",
      args: { path: "README.md" },
    };
  }

  return {
    kind: "text",
    text: `Echo: ${message}`,
  };
}

async function countLines({ path }) {
  const text = await readFile(join(process.cwd(), path), "utf8");
  if (text.length === 0) return 0;
  const lines = text.split("\n").length;
  return text.endsWith("\n") ? lines - 1 : lines;
}
```

fake model 的职责只是演示控制流：

```mermaid
flowchart TD
    Message["用户消息"] --> Decide["固定规则决定是否调用工具"]
    Decide --> Backfill["工具结果回填"]
    Backfill --> Final["固定最终文本"]
```

它不会理解自然语言，也不会产生真实模型输出。换成真实 Provider 时，替换的是“决策来源”，不是 HTTP、SSE 和 Store。

### Runner

```js
async function runAgent(run, message) {
  run.status = "running";
  await appendEvent(run.id, { type: "run_start" });

  try {
    const step = fakeModel(message);

    if (step.kind === "tool_call") {
      await appendEvent(run.id, {
        type: "tool_start",
        toolCallId: step.toolCallId,
        name: step.name,
        args: step.args,
      });

      let isError = false;
      let resultText = "";

      try {
        const lines = await countLines(step.args);
        resultText = `${step.args.path} has ${lines} lines`;
      } catch (error) {
        isError = true;
        resultText = error instanceof Error ? error.message : String(error);
      }

      await appendEvent(run.id, {
        type: "tool_end",
        toolCallId: step.toolCallId,
        name: step.name,
        isError,
      });

      const finalText = isError
        ? `Tool failed: ${resultText}`
        : resultText;

      for (const delta of chunkText(finalText)) {
        await appendEvent(run.id, { type: "text_delta", delta });
      }
    } else {
      for (const delta of chunkText(step.text)) {
        await appendEvent(run.id, { type: "text_delta", delta });
      }
    }

    run.status = "completed";
    await appendEvent(run.id, { type: "run_end", status: "completed" });
  } catch (error) {
    run.status = "failed";
    await appendEvent(run.id, {
      type: "run_end",
      status: "failed",
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    activeRuns -= 1;
    run.listeners.clear();
  }
}

function chunkText(text) {
  const size = 8;
  const chunks = [];
  for (let index = 0; index < text.length; index += size) {
    chunks.push(text.slice(index, index + size));
  }
  return chunks;
}
```

真实实现中，`chunkText` 应替换为 Provider 的流式事件，而不是人为切片。

### 创建 run

```js
async function handleCreateRun(req, res) {
  const body = await readJson(req);
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (!message) {
    sendJson(res, 400, { error: "message is required" });
    return;
  }

  const key = req.headers["idempotency-key"];
  if (typeof key === "string" && idempotency.has(key)) {
    sendJson(res, 200, idempotency.get(key));
    return;
  }

  if (activeRuns >= MAX_ACTIVE_RUNS) {
    sendJson(res, 429, { error: "too many active runs" });
    return;
  }

  const run = createRun();
  const response = { runId: run.id, status: run.status };
  if (typeof key === "string") idempotency.set(key, response);

  activeRuns += 1;
  sendJson(res, 202, response);

  setImmediate(() => {
    runAgent(run, message).catch((error) => {
      console.error("runAgent failed", error);
    });
  });
}
```

顺序很重要：

1. 先校验请求。
2. 再检查幂等键。
3. 再检查并发上限。
4. 先返回 `202`，再后台启动。

如果先启动再返回，客户端可能在响应到达前就收到事件，增加竞态。

### SSE

```js
async function handleEvents(req, res, runId) {
  const run = runs.get(runId);
  if (!run) {
    sendJson(res, 404, { error: "run not found" });
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  res.write(": connected\n\n");

  for (const event of run.events) {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  }

  const listener = (event) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
  run.listeners.add(listener);

  const heartbeat = setInterval(() => {
    res.write(": ping\n\n");
  }, 15_000);

  const cleanup = () => {
    clearInterval(heartbeat);
    run.listeners.delete(listener);
  };

  req.on("close", cleanup);
  res.on("close", cleanup);
}
```

SSE 格式：

```text
data: {"type":"text_delta","delta":"hello"}

```

每个事件以空行结束。注释行以 `:` 开头，适合心跳。

### 路由

```js
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === "POST" && url.pathname === "/api/runs") {
      await handleCreateRun(req, res);
      return;
    }

    const eventMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/events$/);
    if (req.method === "GET" && eventMatch) {
      await handleEvents(req, res, eventMatch[1]);
      return;
    }

    const runMatch = url.pathname.match(/^\/api\/runs\/([^/]+)$/);
    if (req.method === "GET" && runMatch) {
      const run = runs.get(runMatch[1]);
      if (!run) {
        sendJson(res, 404, { error: "run not found" });
        return;
      }
      sendJson(res, 200, { runId: run.id, status: run.status });
      return;
    }

    if (req.method === "GET" && url.pathname === "/") {
      const html = await readFile(join(process.cwd(), "index.html"));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    sendJson(res, 404, { error: "not found" });
  } catch (error) {
    if (!res.headersSent) {
      sendJson(res, 500, {
        error: error instanceof Error ? error.message : "internal error",
      });
    } else {
      res.end();
    }
  }
});

server.listen(PORT, () => {
  console.log(`http://localhost:${PORT}`);
});
```

## 前端

创建 `index.html`：

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Mini Agent</title>
  </head>
  <body>
    <form id="form">
      <input id="message" value="Count the lines in README.md" />
      <button>Run</button>
    </form>
    <pre id="output"></pre>

    <script>
      const form = document.querySelector("#form");
      const input = document.querySelector("#message");
      const output = document.querySelector("#output");
      let source;

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        output.textContent = "";
        source?.close();

        const response = await fetch("/api/runs", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({ message: input.value }),
        });

        const data = await response.json();
        if (!response.ok) {
          output.textContent = data.error;
          return;
        }

        source = new EventSource(`/api/runs/${data.runId}/events`);

        source.onmessage = (messageEvent) => {
          const agentEvent = JSON.parse(messageEvent.data);

          if (agentEvent.type === "text_delta") {
            output.textContent += agentEvent.delta;
          } else if (agentEvent.type === "tool_start") {
            output.textContent += `\n[tool] ${agentEvent.name}\n`;
          } else if (agentEvent.type === "tool_end") {
            output.textContent += `[tool end] ${agentEvent.name}\n`;
          } else if (agentEvent.type === "run_end") {
            output.textContent += `\n[${agentEvent.status}]\n`;
            source.close();
          }
        };

        source.onerror = () => {
          output.textContent += "\n[connection lost]\n";
        };
      });
    </script>
  </body>
</html>
```

浏览器的 `EventSource` 会自动重连，但默认不会带自定义请求头。需要认证时，常见做法是：

- 同源 Cookie 认证。
- 短期签名 URL。
- 用 `fetch()` 手动读取 `text/event-stream`，自己实现重连和请求头。

## 持久化与恢复

`appendEvent()` 同时做两件事：

1. 把事件追加到内存数组，供当前订阅者使用。
2. 把事件追加到 JSONL 文件，供重启后的审计或恢复程序读取。

读取历史：

```js
async function loadEvents(runId) {
  const text = await readFile(runFile(runId), "utf8");
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
```

这里的示例服务器启动时没有扫描 `.agent-data` 重建 `runs`，所以重启后 `GET /api/runs/:id` 仍会返回 404。`loadEvents()` 展示的是恢复所需的第一步。完整恢复还要重建 run 状态、找出未完成事件、标记被中断的 run，并决定是否允许继续执行或只读查看。

生产环境要处理：

- 最后一行可能只写了一半。
- 文件可能损坏。
- 事件可能重复。
- 多个进程同时写同一个文件。

更稳的做法是给事件加递增 `seq`，读取时按 `seq` 去重，并在写入时使用单写者或数据库事务。

## 幂等与重复提交

用户双击按钮、网络重试、代理重放都可能创建重复 run。`Idempotency-Key` 用于把重复请求映射到同一个结果：

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    C->>S: 第一次请求 key=abc
    S-->>C: 创建 run r1
    C->>S: 第二次请求 key=abc
    S-->>C: 返回 r1，不再创建
```

注意：

- 幂等键应有有效期。
- 幂等表也要持久化，否则重启后失效。
- 相同 key、不同请求体应返回冲突，而不是静默复用。
- 幂等只保证“创建”不重复，不保证工具副作用天然幂等。

## 并发与背压

`MAX_ACTIVE_RUNS` 是应用级并发上限。它防止一个用户提交大量任务拖垮进程。

还要考虑：

- 每个 run 的 SSE 连接数。
- 事件数组无限增长。
- JSONL 文件过大。
- 慢客户端导致 `res.write()` 返回 false。

最小实现可以直接丢弃慢客户端；生产实现应：

1. 监听 `res.write()` 返回值。
2. 缓冲有限事件。
3. 超过阈值时断开慢客户端。
4. 客户端重连后从 `Last-Event-ID` 或 `seq` 恢复。

## 优雅退出

```js
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`received ${signal}`);

  server.close();

  for (const run of runs.values()) {
    if (run.status === "running" || run.status === "queued") {
      run.controller.abort();
      run.status = "aborted";
      await appendEvent(run.id, { type: "run_end", status: "aborted" });
    }
  }

  setTimeout(() => process.exit(1), 5_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
```

退出流程：

```mermaid
flowchart TD
    Signal["SIGINT / SIGTERM"] --> Stop["停止接受新请求"]
    Stop --> Abort["abort 所有运行中的 run"]
    Abort --> Flush["写入 run_end"]
    Flush --> Close["关闭 SSE 连接"]
    Close --> Exit["进程退出"]
```

不要直接 `process.exit()`，否则可能丢失最后几条事件。

## 常见错误

### 错误一：在 SSE 响应后写 JSON 错误

响应头一旦发送，就不能再 `sendJson(res, 500, ...)`。必须在写 SSE 头之前完成所有可能失败的检查。

### 错误二：把普通日志写到 SSE 流

SSE 流只能写合法事件或注释。调试日志应写 stderr 或独立日志文件。

### 错误三：客户端断线后继续写

`req.on("close")` 和 `res.on("close")` 都要清理监听器，否则内存会持续增长。

### 错误四：把 `run_end` 当成 HTTP 响应结束

`POST /api/runs` 的响应只表示 run 已创建。真正的完成信号在 SSE 的 `run_end`。

### 错误五：没有限制请求体

无限读取请求体会导致内存耗尽。必须设置大小上限并在超限时销毁请求。

## 练习

### 练习一：增加取消接口

增加 `POST /api/runs/:id/abort`：

- 调用 `run.controller.abort()`。
- 写入 `run_end`，状态为 `aborted`。
- 重复取消应幂等。

### 练习二：断线重放

给每个事件加 `seq`：

- SSE 支持 `Last-Event-ID`。
- 重连时只发送 `seq` 之后的事件。
- 客户端去重。

### 练习三：替换 fake model

把 `fakeModel()` 换成 Pi SDK：

- 用 `createAgentSession()` 创建 Session。
- 订阅 `text_delta` 和工具事件。
- 映射成本章的事件协议。
- 保持 `run_end` 在所有后处理结束后发送。

验收标准：不把 `agent_end` 当成最终结束，等待 `agent_settled`。

## 自测

1. 为什么 `POST /api/runs` 返回 `202` 而不是等待 Agent 完成？
2. SSE 事件为什么要带 `runId`？
3. `appendEvent()` 为什么同时写内存和文件？
4. 幂等键能保证工具副作用只执行一次吗？
5. 客户端断开后不清理监听器会发生什么？
6. 为什么 SSE 头要在所有校验之后发送？

7. 为什么把 `run_end` 当成 HTTP 响应结束会出问题？
8. 为什么示例服务器重启后 `GET /api/runs/:id` 仍返回 404？

### 参考答案

::: details 第 1 题 · 为什么返回 202
HTTP 响应一旦开始发送就不能再改状态码；而一次 Agent run 可能跑几十秒、包含多个工具调用。如果在 `POST` 里等它结束，连接会被代理或浏览器超时切断，中途也无法推送任何事件。

所以创建接口只做校验、建 run、返回 `202` 和 `runId`，完成信号由 SSE 的 `run_end` 承担。代码里先 `sendJson` 再 `setImmediate` 启动 `runAgent`，也是为了避免客户端还没收到响应就先后收到事件，产生竞态。
:::

::: details 第 2 题 · 事件携带 runId
SSE 连接的粒度是 run，但事件会进入日志、审计和多个 run 混排的排查场景；每个事件带 `runId`，客户端才能确认事件属于哪次运行，服务端才能把事件写回正确的 JSONL，排查时也能按 run 过滤。

`appendEvent()` 统一补齐 `runId` 和 `at` 时间戳，保证内存里推送的记录和落盘的记录是同一份内容，不需要两处各拼一次。
:::

::: details 第 3 题 · 内存与 JSONL 双写
两件事同时做：一是把事件推进内存数组并通知 `listeners`，让当前 SSE 订阅者立刻收到增量；二是追加到 JSONL，供重启后的审计和恢复程序读取。

只有内存，进程退出就全丢；只有文件，订阅者拿不到实时文本。正文也提醒示例服务器启动时没有扫描 `.agent-data` 重建 `runs`，所以重启后 `GET /api/runs/:id` 仍返回 404，`loadEvents()` 只是恢复的第一步，完整恢复还要重建状态、标记被中断的 run。
:::

::: details 第 4 题 · 幂等键的边界
不能。`Idempotency-Key` 只保证“创建 run”这个动作不重复：同一 key 的第二次请求直接返回第一次的 `runId`，不再新建 run。工具副作用是否只执行一次，取决于工具自身是否幂等。

还要注意三点：幂等键应有有效期；幂等表要持久化，否则重启后失效；相同 key 但请求体不同应返回冲突，而不是静默复用旧结果。双击按钮能防住，但“创建成功、工具写入两次”这类问题不在它的职责范围。
:::

::: details 第 5 题 · 监听器泄漏的后果
`run.listeners` 是 Set，listener 闭包持有 `res`。客户端断开后不删除，`res` 就永远无法回收，内存随断线次数持续增长；`setInterval` 心跳也不会停，继续往已关闭的响应写 `: ping`，写入报错。

所以 `req.on("close")` 和 `res.on("close")` 都要注册同一个 `cleanup`：`clearInterval(heartbeat)` 并从 `run.listeners` 删除 listener。两个事件都监听，是因为不同运行时和代理下哪个先触发并不固定。
:::

::: details 第 6 题 · SSE 响应头的时机
`writeHead` 之后 `headersSent` 为 true，状态码和响应头都无法再改。若先发 SSE 头再发现 run 不存在，就只能 `res.end()`，客户端拿到一个 200 的空流，而不是 404，排查时无法区分“没有这个 run”和“连接被断开”。

所以要先完成 `runs.get(runId)` 这类可能失败的检查，再写 `text/event-stream` 头。路由的 `catch` 里同样要判断 `res.headersSent`：未发送就返回 JSON 500，已发送只能结束响应。
:::


::: details 第 7 题 · 两个通道的生命周期不同

HTTP 响应在 `POST /api/runs` 时就结束了，返回的是 `202` 和 `runId`；`run_end` 是后来通过 SSE 推送的业务事件。

若在 SSE 里尝试再写一次 HTTP JSON，会破坏协议流；客户端应把 `run_end` 当作 run 的状态变化，而不是响应体。

:::

::: details 第 8 题 · 事件文件不等于运行状态

示例把事件追加到 `.agent-data`，但启动时没有扫描目录重建 `runs` 内存状态。`loadEvents()` 只是恢复的第一步，完整恢复还要重建 run 表并标记被中断的 run。

这正是“骨架不是平台”的含义：持久化事件只是素材，状态机恢复仍需显式实现。

:::


## 下一章

下一章整理一套按“症状、层次、验证、修复”组织的调试方法，覆盖 Agent、Session、RPC、SSE、SQLite 和子进程问题。
