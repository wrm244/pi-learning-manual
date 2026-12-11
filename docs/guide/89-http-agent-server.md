---
title: "第 89 章 实战：写一个 HTTP + SSE Agent Server"
description: "第 88 章实现了 JSONL CLI。本章把同一套事件模型搬到 HTTP：`POST /api/runs` 创建 run；`GET /api/runs/:id/events` 用 SSE 订阅事件；`POST /api/runs/:…"
---

# 第 89 章 实战：写一个 HTTP + SSE Agent Server

## 本章目标

第 88 章实现了 JSONL CLI。本章把同一套事件模型搬到 HTTP：

- `POST /api/runs` 创建 run。
- `GET /api/runs/:id/events` 用 SSE 订阅事件。
- `POST /api/runs/:id/cancel` 取消。
- `GET /api/runs/:id` 查询状态。
- 每个 run 维护一个事件日志，支持断线重连。

这是第 84 章全栈 Agent 的最小版本。所有代码只使用 Node 内置模块。

## 前置知识

先读第 27、36、37、69、72、78、79、88 章。需要理解 HTTP、SSE、事件流、背压和 run 状态机。

## 关键术语

| 术语 | 含义 |
|---|---|
| run | 一次 Agent 执行 |
| session | 一组连续 run 的上下文 |
| event log | 按 run 保存的事件数组 |
| SSE client | 通过 HTTP 长连接接收事件 |
| lastEventId | 客户端最后收到的事件序号 |
| in-memory | 仅进程内存中保存，重启后丢失 |

### HTTP 是信封，SSE 是广播

`POST /api/runs` 创建 run 并返回 `202` + `runId`；`GET /api/runs/:id/events` 用 SSE 订阅；`GET /api/runs/:id` 查状态；`POST /api/runs/:id/cancel` 只设置取消标志。

命令响应和事件流分离：响应确认受理，进度与完成走事件。重连时带 `lastEventId`，服务端跳过 `id <= lastEventId` 的记录，只补发缺失部分。

## API 设计

```text
POST /api/runs
body: { "sessionId": "s1", "prompt": "解释 SSE" }
response: { "runId": "r1", "status": "queued" }

GET /api/runs/r1
response: { "runId": "r1", "status": "running" }

GET /api/runs/r1/events?lastEventId=2
content-type: text/event-stream

POST /api/runs/r1/cancel
response: { "accepted": true }
```

```mermaid
flowchart LR
    Browser["浏览器"] -->|POST /runs| HTTP["Node HTTP Server"]
    Browser -->|GET /events| SSE["SSE 连接"]
    HTTP --> Run["Run 状态机"]
    Run --> Log["内存事件日志"]
    Log --> SSE
    Run --> Fake["Fake Agent"]
```

### 心跳用注释行，是因为它不该是事件

SSE 中以 `:` 开头的行是注释，浏览器不会解析成事件，也不会触发监听器。每 15 秒写一次 `: heartbeat\n\n`，只为让代理与 CDN 看到连接活跃。

事件日志存在 `Map` 里：重启即丢、只增不减、多进程不共享、无淘汰策略。上线前必须落到共享存储并加保留策略。

## 文件结构

```text
http-agent/
├── package.json
└── server.js
```

## 完整服务器

```js
import http from "node:http";
import { randomUUID } from "node:crypto";

const runs = new Map();

function readJson(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];

    request.on("data", (chunk) => {
      chunks.push(chunk);
    });

    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });

    request.on("error", reject);
  });
}

function json(response, status, body) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload)
  });
  response.end(payload);
}

function appendEvent(run, type, data) {
  const event = {
    id: run.events.length + 1,
    type,
    ...data
  };

  run.events.push(event);

  for (const client of run.clients) {
    if (client.closed || event.id <= client.lastEventId) continue;

    const frame = `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    client.lastEventId = event.id;
    client.response.write(frame);
  }
}

async function executeRun(run) {
  run.status = "running";
  appendEvent(run, "agent_start", {});

  const deltas = ["收到 ", run.prompt, "。", "这是 fake agent 的回答。"];

  for (const delta of deltas) {
    if (run.cancelled) {
      appendEvent(run, "agent_aborted", {});
      run.status = "cancelled";
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
    appendEvent(run, "message_update", { delta });
  }

  appendEvent(run, "agent_settled", {});
  run.status = "settled";
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");

  try {
    if (request.method === "POST" && url.pathname === "/api/runs") {
      const body = await readJson(request);

      if (
        typeof body.prompt !== "string" ||
        typeof body.sessionId !== "string"
      ) {
        json(response, 400, { error: "prompt and sessionId must be strings" });
        return;
      }

      const run = {
        id: `r_${randomUUID()}`,
        sessionId: body.sessionId,
        prompt: body.prompt,
        status: "queued",
        cancelled: false,
        events: [],
        clients: new Set()
      };

      runs.set(run.id, run);
      json(response, 202, { runId: run.id, status: run.status });

      executeRun(run).catch((error) => {
        appendEvent(run, "run_failed", { error: String(error) });
        run.status = "failed";
      });
      return;
    }

    const runMatch = url.pathname.match(/^\/api\/runs\/([^/]+)$/);
    if (request.method === "GET" && runMatch) {
      const run = runs.get(runMatch[1]);
      if (!run) {
        json(response, 404, { error: "run not found" });
        return;
      }

      json(response, 200, {
        runId: run.id,
        sessionId: run.sessionId,
        status: run.status,
        eventCount: run.events.length
      });
      return;
    }

    const cancelMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/cancel$/);
    if (request.method === "POST" && cancelMatch) {
      const run = runs.get(cancelMatch[1]);
      if (!run) {
        json(response, 404, { error: "run not found" });
        return;
      }

      const accepted = run.status === "queued" || run.status === "running";
      run.cancelled = accepted;
      json(response, 200, { accepted });
      return;
    }

    const eventsMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/events$/);
    if (request.method === "GET" && eventsMatch) {
      const run = runs.get(eventsMatch[1]);
      if (!run) {
        json(response, 404, { error: "run not found" });
        return;
      }

      response.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no"
      });

      const client = {
        response,
        lastEventId: Number(url.searchParams.get("lastEventId") ?? 0),
        closed: false
      };

      run.clients.add(client);

      for (const event of run.events) {
        if (event.id <= client.lastEventId) continue;

        const frame = `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
        client.lastEventId = event.id;
        response.write(frame);
      }

      const heartbeat = setInterval(() => {
        if (!client.closed) {
          response.write(": heartbeat\n\n");
        }
      }, 15000);

      response.on("close", () => {
        client.closed = true;
        clearInterval(heartbeat);
        run.clients.delete(client);
      });
      return;
    }

    json(response, 404, { error: "not found" });
  } catch (error) {
    json(response, 400, { error: String(error) });
  }
});

server.listen(3000, () => {
  console.log("http agent listening on http://localhost:3000");
});
```

## 关键实现解释

### 1. 命令响应立即返回

```js
json(response, 202, { runId: run.id, status: run.status });
executeRun(run);
```

HTTP 响应不等待 Agent 结束。客户端拿到 `runId` 后订阅事件。

### 2. 每个 run 保存事件日志

```js
run.events.push(event);
```

这让断线重连成为可能。客户端带上 `lastEventId`，服务端只补发之后的事件。

### 3. SSE 使用 event 名

```text
id: 3
event: message_update
data: {"id":3,"type":"message_update","delta":"..."}
```

浏览器可以按 event 名监听：

```js
source.addEventListener("message_update", (message) => {
  const event = JSON.parse(message.data);
  renderDelta(event.delta);
});
```

### 4. 心跳防止代理断连

```js
response.write(": heartbeat\n\n");
```

SSE 注释行不会被浏览器当成事件，但能保持连接活跃。

### 5. 取消只是设置标志

```js
run.cancelled = accepted;
```

Fake Agent 在循环下一次迭代检查它。真实系统要传 `AbortSignal` 给 Provider 和工具。

## 运行与验证

启动：

```bash
node server.js
```

创建 run：

```bash
curl -s -X POST http://localhost:3000/api/runs \
  -H 'content-type: application/json' \
  -d '{"sessionId":"s1","prompt":"解释 SSE"}'
```

假设得到 `runId`，订阅事件：

```bash
curl -N 'http://localhost:3000/api/runs/RUN_ID/events'
```

查询状态：

```bash
curl -s http://localhost:3000/api/runs/RUN_ID
```

取消：

```bash
curl -s -X POST http://localhost:3000/api/runs/RUN_ID/cancel
```

## 这个示例刻意省略了什么

| 省略项 | 真实系统需要做什么 |
|---|---|
| 认证 | 验证用户身份和 session 权限 |
| 持久化 | run 和事件不能只放内存 |
| 背压恢复 | `write()` 返回 false 后等待 drain 并补发 |
| 多 worker | 事件日志需要跨进程共享 |
| 输入 schema | 校验 prompt 长度、sessionId 格式 |
| 限流 | 防止单用户创建无限 run |
| 幂等 | 同一 requestId 重复提交不能创建两个 run |
| 安全 | 工具执行权限和沙箱 |

这些缺口正是第 70 到 77 章和第 84 章要解决的问题。

## 练习

1. 给 `POST /api/runs` 增加 `requestId`，重复请求返回同一个 run。
2. 把 `runs` 和事件写入 JSONL，进程重启后能恢复。
3. 修复背压：当 `write()` 返回 false 时暂停补发，等到 `drain` 后继续。
4. 给 SSE 增加 `lastEventId` 重连测试：先读两条，断开，再从 2 之后订阅。
5. 把 fake agent 换成第 88 章的 JSONL 子进程协议。

## 自测

1. 为什么创建 run 的 HTTP 响应不等待 Agent 结束？
2. `lastEventId` 为什么能支持断线恢复？
3. SSE 心跳为什么使用注释行？
4. 内存事件日志有什么限制？
5. 取消后为什么不能立刻把状态设为 settled？

6. 为什么事件订阅用 GET，而不是 POST？
7. 为什么内存事件日志不能直接当生产存储？


### 参考答案

::: details 第 1 题 · 长任务不占住 HTTP 请求
一次 Agent run 可能要几十秒甚至几分钟，还要流式输出。如果 `POST /api/runs` 等到结束才返回，请求会一直挂起，容易撞上代理或客户端超时，也拿不到中间进度。

所以服务端先建 run、写入 `runs`，立即返回 `202` 和 `runId`，再由 `executeRun(run)` 在后台推进；客户端拿 `runId` 去订阅 `/events`。这也是“命令响应”和“事件流”分离的原因：响应只确认受理，进度走 SSE。
:::

::: details 第 2 题 · `lastEventId` 是补发游标
每个 run 把事件追加进 `run.events`，并给每条分配递增 `id`。客户端重连时把最后收到的 id 作为 `lastEventId` 查询参数带上，服务端遍历日志时跳过 `event.id <= client.lastEventId` 的记录，只补发之后的事件。

这样断线期间产生的事件不会丢，也不会重复推送。它能成立的前提正是“每个 run 保存事件日志”——没有日志，重连后只剩新事件，中间那段就永久缺失了。
:::

::: details 第 3 题 · 注释行只保活，不产生事件
SSE 以 `:` 开头的行是注释，浏览器不会把它解析成事件，也不会触发 `addEventListener`。服务端每 15 秒写一次 `: heartbeat\n\n`，只是往连接里送一点字节。

作用是让反向代理、CDN 和负载均衡看到连接仍活跃，避免 idle timeout 把长连接掐掉；同时客户端也能据此判断连接还在。如果用心跳事件代替注释，客户端就要处理一堆无意义的业务事件，还得额外过滤。
:::

::: details 第 4 题 · 内存日志的四条边界
`runs` 是 `Map`，事件存在 `run.events` 数组里，所以：进程重启后全部丢失；事件只增不减，长 run 会持续占内存；多 worker 或多进程之间无法共享，订阅到别的进程就查不到；也没有淘汰策略，历史 run 会一直留着。

这正是“刻意省略”表里列出的持久化与多 worker 缺口。要上线就得把 run 和事件落到磁盘或共享存储，并给日志加上保留与截断策略。
:::

::: details 第 5 题 · 取消是标志，settled 是事实
`POST /cancel` 只是把 `run.cancelled` 设为 true 并返回 `accepted`，真正的停止发生在 `executeRun` 循环的下一次检查：它会发 `agent_aborted`、把状态改成 `cancelled` 然后返回。

如果接口里立刻把状态写成 `settled`，就会出现“已结束”但循环还在跑、后续还可能写事件的矛盾状态，前端也会提前收起界面。正确做法是让状态机自己走到终态，客户端以 `agent_settled` 或 `agent_aborted` 事件为准。
:::


::: details 第 6 题 · GET 语义天然适合只读订阅

`GET /api/runs/:id/events` 只建立事件订阅，不修改 run 状态；能被浏览器 `EventSource` 直接使用，也便于带 `Last-Event-ID` 头和查询参数恢复。

取消与创建才用 POST，因为它们会改变状态。

:::

::: details 第 7 题 · 进程内状态没有持久性

`runs` 是内存 `Map`，事件数组随进程消失；长 run 会持续占内存；多 worker 订阅到别的进程就查不到事件。

生产实现要把 run 与事件写入磁盘或共享存储，并给日志加截断与过期策略。

:::

## 下一章

附录会补充术语、命令、常见问题和主题索引。完成这两章实战后，再回看第 84 章的最小全栈 Agent，会更容易看清哪些是核心机制，哪些是工程增强。
