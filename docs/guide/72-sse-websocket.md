---
title: "第 72 章 SSE 与 WebSocket"
description: "Agent 工作不是一瞬间完成的：模型文本会逐段到达，工具会开始和结束，运行可能取消或重试。浏览器需要持续接收这些变化。本章比较两种长连接方式：Server-Sent Events（SSE）：服务器到客户端的单向事件流；WebSocket：…"
---

# 第 72 章 SSE 与 WebSocket

## 本章目标

Agent 工作不是一瞬间完成的：模型文本会逐段到达，工具会开始和结束，运行可能取消或重试。浏览器需要持续接收这些变化。本章比较两种长连接方式：

- Server-Sent Events（SSE）：服务器到客户端的单向事件流。
- WebSocket：握手之后的双向消息协议。

本章会覆盖事件格式、心跳、断线重连、`Last-Event-ID`、代理缓冲、清理、背压和 Origin 安全。

## 前置知识

先读第 15、20、25、27、28、70 章。尤其要理解 HTTP 响应流、定时器和事件监听器的清理。

## 先选方向

| 需求 | 推荐 |
|---|---|
| 浏览器只接收 Agent 事件 | SSE |
| 客户端只发启动命令，事件由服务器推 | SSE |
| 同一连接高频双向消息 | WebSocket |
| 需要二进制帧、房间广播、低延迟交互 | WebSocket |
| 简单、可重连、穿过常见代理 | SSE |

SSE 是普通 HTTP 响应，只是 `Content-Type` 为 `text/event-stream`，连接保持打开。WebSocket 通过 HTTP Upgrade 开始，之后不再使用 HTTP 请求/响应语义。

```mermaid
flowchart TB
    Browser["浏览器"]
    Client["自动化客户端"]
    API["Node HTTP API"]
    Run["Agent run"]

    Browser -->|"POST /api/runs"| API
    Browser -->|"GET /events (SSE)"| API
    Client -->|"POST /api/runs"| API
    Client -->|"GET /events (SSE)"| API
    API --> Run
    Run -->|"text / tool / done 事件"| API
```

如果客户端还要在运行中发送“暂停”“批准工具”“切换模型”，可以选择 WebSocket，或者继续用 SSE 接收事件、另开普通 POST 发送控制命令。后者更容易重连和审计。

## SSE 帧格式

每个事件由字段行组成，以空行结束：

```text
event: text_delta
id: 42
retry: 3000
data: {"delta":"hello"}

event: done
data: {"runId":"abc"}

```

字段含义：

- `event`：事件名。不写时默认 `message`。
- `data`：数据行，可以有多行；客户端会把它们用换行连接。
- `id`：事件 ID，浏览器重连时会放进 `Last-Event-ID`。
- `retry`：建议的重连等待毫秒数。
- 注释行以 `:` 开头，常用作心跳。

发送 JSON 时，`JSON.stringify` 不会产生裸换行，因此通常可以放在一行 `data:` 里。不要拼接未经转义的用户文本，否则其中的换行可能伪造帧边界。

### SSE 像广播，WebSocket 像对讲机

| 维度 | SSE | WebSocket |
|---|---|---|
| 方向 | 服务器 → 客户端 | 双向 |
| 传输 | 普通 HTTP 长连接 | HTTP Upgrade 后的独立协议 |
| 重连 | `EventSource` 自动 | 应用自己实现 |
| 适合 | Agent 事件流、日志推送 | 聊天、协同、需要客户端持续上行 |

Agent 大多只需要服务端单向推事件，SSE 更简单；只有需要高频双向交互时才值得引入 WebSocket 的复杂度。

## 最小 SSE 服务器

```js
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

const runs = new Map();

function sendEvent(response, event, data, id = ++response.eventId) {
  response.write(`id: ${id}\n`);
  response.write(`event: ${event}\n`);
  response.write(`data: ${JSON.stringify(data)}\n\n`);
  return id;
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  const match = /^\/api\/runs\/([^/]+)\/events$/.exec(url.pathname);

  if (request.method !== "GET" || !match) {
    response.writeHead(404).end();
    return;
  }

  const runId = decodeURIComponent(match[1]);
  const run = runs.get(runId);
  if (!run) {
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "not_found" }));
    return;
  }

  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  response.flushHeaders?.();
  response.eventId = 0;

  const replayAfter = Number(request.headers["last-event-id"] ?? 0);
  for (const entry of run.events) {
    if (entry.id > replayAfter) {
      sendEvent(response, entry.event, entry.data, entry.id);
    }
  }

  const subscriber = (entry) => {
    sendEvent(response, entry.event, entry.data, entry.id);
  };
  run.subscribers.add(subscriber);

  const heartbeat = setInterval(() => {
    response.write(": keep-alive\n\n");
  }, 15_000);

  const cleanup = () => {
    clearInterval(heartbeat);
    run.subscribers.delete(subscriber);
  };

  request.on("close", cleanup);
  response.on("close", cleanup);
  response.on("error", cleanup);
});
```

这段代码省略了 run 如何执行，只展示连接管理。实际系统应确保 `cleanup` 幂等：`close` 和 `error` 可能先后触发，重复清理不能出错。

### 响应头

- `text/event-stream`：SSE 的协议标识。
- `no-cache`：允许缓存会破坏实时性。
- `no-transform`：阻止某些代理压缩或改写内容。
- `x-accel-buffering: no`：对 nginx 一类代理的常见提示，不同代理名称可能不同。
- `flushHeaders()`：尽早把响应头发给客户端。

代理缓冲是 SSE 最常见的“本地能跑，线上不动”原因。事件已经写出，但代理攒够缓冲区才转发。部署时要检查 nginx、CDN 和云平台的流式设置与超时。

## 心跳与断线重连

双向都可能在对方不知道的情况下断开。服务器定期发送注释行，可以：

- 让代理认为连接仍活跃。
- 让客户端更早发现连接已死。
- 防止中间设备按空闲时间断开。

浏览器 `EventSource` 会自动重连。服务器可以在响应中发送：

```text
retry: 3000
```

并保存带 ID 的事件。重连时浏览器会发送：

```http
Last-Event-ID: 42
```

服务器从 43 开始补发。注意：

- ID 应来自持久化或可重放的事件日志，而不是每次连接重新从 1 开始。
- 重放窗口要有上限，否则长期运行会无限增长。
- 不能保证 exactly-once；客户端事件处理要能去重。

```mermaid
sequenceDiagram
    participant B as Browser EventSource
    participant S as SSE server
    participant Log as Event log

    B->>S: GET /events
    S->>Log: 读取事件
    Log-->>S: event 1..42
    S-->>B: id 1..42
    Note over B,S: 网络断开
    B->>S: GET /events<br/>Last-Event-ID: 42
    S->>Log: 读取 id > 42
    Log-->>S: event 43..
    S-->>B: id 43..
```

## 客户端读取 SSE

浏览器：

```js
const events = new EventSource(`/api/runs/${runId}/events`);

events.addEventListener("text_delta", (event) => {
  const data = JSON.parse(event.data);
  output.textContent += data.delta;
});

events.addEventListener("done", () => {
  events.close();
});

events.addEventListener("error", () => {
  // EventSource 默认会重连。若要停止，调用 events.close()。
});
```

Node 没有假设一定可用的全局 `EventSource` 时，可以用 `fetch` 和流解析。解析时必须处理 CRLF、跨 chunk 的行和空行边界。完整生产解析器应遵循 SSE 规范，而不是只用 `indexOf("\n\n")`。

## SSE 的安全性与清理

- SSE 仍是 HTTP，需要认证和授权。`EventSource` 会携带同源 cookie。
- 检查 Origin，防止恶意网站建立跨站事件流。
- 每个连接都要有最大生命周期和最大事件缓存。
- 客户端断开后移除订阅者，清理定时器。
- 运行取消、服务器关闭、Session 删除时主动结束流。
- 不要将 API key 放在 SSE URL 中。
- 事件内容可能来自模型或工具输出，前端渲染要防 XSS。

如果使用 `response.write()` 大量推送，必须考虑背压。可以维护队列，在 `drain` 前暂停生产，或者合并高频 delta。否则慢客户端会让内存增长。

## WebSocket：握手之后是另一种协议

WebSocket 以一个 HTTP Upgrade 请求开始：

```http
GET /ws HTTP/1.1
Host: app.example
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Key: <random>
Sec-WebSocket-Version: 13
```

服务器返回 `101 Switching Protocols` 后，连接变成双向帧协议。不要手写握手和帧解析；使用成熟库，例如仓库中 p2/p4 使用的 `ws`。

```js
import { WebSocketServer } from "ws";

const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (request, socket, head) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname !== "/ws") {
    socket.destroy();
    return;
  }

  // 在这里校验 cookie、Origin 和会话权限。
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit("connection", ws, request);
  });
});

wss.on("connection", (ws) => {
  const ping = setInterval(() => {
    if (ws.readyState === ws.OPEN) ws.ping();
  }, 30_000);

  ws.on("message", (data, isBinary) => {
    if (isBinary || data.length > 64 * 1024) {
      ws.close(1009, "message too large");
      return;
    }
    // 校验并处理 JSON 消息。
  });

  ws.on("close", () => clearInterval(ping));
  ws.on("error", () => clearInterval(ping));
});
```

WebSocket 的生命周期：

```mermaid
stateDiagram-v2
    [*] --> Connecting
    Connecting --> Open: 101 Switching Protocols
    Connecting --> Closed: 握手失败
    Open --> Open: 文本 / 二进制帧
    Open --> Closing: close frame
    Open --> Failed: 网络错误 / 协议错误
    Closing --> Closed: 双方确认
    Failed --> Closed
    Closed --> [*]
```

### WebSocket 的 ping/pong

`ping` 和 `pong` 是协议控制帧，不由页面 JavaScript 直接处理。服务器发送 ping，客户端栈自动回 pong。可以结合超时判断连接是否“半开”。

不要与业务层 JSON 的 `{type:"ping"}` 混淆。协议层 ping 用于保活和探测；业务 ping 若有额外含义，应在应用中单独定义。

### 背压

`ws.send()` 是异步的。检查 `ws.bufferedAmount`，当积压超过阈值时暂停生产或关闭连接。广播时需要为每个客户端维护独立队列，不能用一个慢客户端拖住所有人。

## SSE 与 WebSocket 对比

| 维度 | SSE | WebSocket |
|---|---|---|
| 方向 | 服务器到客户端 | 双向 |
| 协议 | HTTP 响应流 | HTTP Upgrade 后独立帧协议 |
| 自动重连 | `EventSource` 内置 | 需要自己实现 |
| 消息格式 | 文本事件 | 文本或二进制帧 |
| 代理兼容 | 通常更好 | 需要 Upgrade 支持 |
| 认证 | cookie/header | 握手时可带 cookie/header |
| 复杂度 | 低 | 高 |
| 典型用途 | 通知、日志、Agent 流 | 聊天、协作、实时控制 |

### 心跳、重连与背压是三件事

SSE 的 `id:` 配合客户端自动携带的 `Last-Event-ID`，让断线后能从断点续传；`retry:` 控制重连间隔；注释行 `:` 用作心跳，防止代理按空闲时间断连。

WebSocket 有 `ping/pong` 帧做活跃检测，但重连策略要自己写。两种连接都要处理 `write()` 返回 `false`：暂停写入、等 `drain`，并在客户端断开时清理订阅与定时器。

## 常见误解

1. “SSE 是 WebSocket 的简化版”。SSE 是单向 HTTP 流，不提供客户端消息通道。
2. “浏览器会自动重连，所以服务器不用保存事件”。若事件只存在内存中，断线期间的事件会丢失。
3. “写了 `flushHeaders` 就不会被代理缓冲”。代理仍可能缓冲，需要端到端配置。
4. “WebSocket 握手成功后就不用鉴权”。每条消息仍要检查会话、权限和输入。
5. “连接断开后定时器会自动清理”。必须显式监听 `close` 并清理。
6. “`response.end()` 可以随便调用多次”。结束一次响应后不能再写。

## 自测与练习

1. 给 SSE 服务器增加 `event: heartbeat`，验证浏览器能收到。
2. 保存最近 100 个事件，模拟断线后用 `Last-Event-ID` 重放。
3. 客户端断开后打印订阅者数量，确认没有泄漏。
4. 用 WebSocket 实现同样的文本 delta 推送，并比较代码量和重连逻辑。
5. 写出三个可能导致“本地 SSE 正常、线上卡住”的原因。
6. 为什么 WebSocket 消息仍要做大小限制和权限检查？

7. SSE 的 `id:` 字段为什么对断线重连重要？
8. 为什么 WebSocket 不能照搬 SSE 的重连思路？

### 参考答案

::: details 第 1 题 · 心跳事件与浏览器验证
复用心跳定时器，但把注释行换成真正的事件，客户端才能用 `addEventListener("heartbeat")` 收到——注释行只用于保活，不触发任何事件监听。

```js
const heartbeat = setInterval(() => {
  sendEvent(response, "heartbeat", { at: Date.now() });
}, 15_000);
```

验证时打开浏览器 Network 面板的 EventStream 视图，或在控制台挂监听器，确认约每 15 秒出现一次。`cleanup` 里要 `clearInterval(heartbeat)`；心跳仍走 `sendEvent`（带 `id`），因为重连后的新连接不会收到旧连接上写过的事件。
:::

::: details 第 2 题 · 断线重连的事件补发
把 `run.events` 改成固定容量的环形队列（例如最近 100 条），每条保留递增 `id`。连接建立时读取请求头：

```js
const replayAfter = Number(request.headers["last-event-id"] ?? 0);
for (const entry of run.events) {
  if (entry.id > replayAfter) {
    sendEvent(response, entry.event, entry.data, entry.id);
  }
}
```

补发从 43 开始，因为浏览器回传的是最后成功处理的事件 ID。要点：ID 必须来自持久的、单调递增的事件日志，而不是每次连接从 1 开始；窗口要有上限，否则长期运行会无限增长；仍不保证 exactly-once，客户端要按 `id` 去重。
:::

::: details 第 3 题 · 订阅者泄漏检测
在 `cleanup` 里删除订阅者、清定时器，并同时挂到 `request.on("close")`、`response.on("close")`、`response.on("error")` 上；`Set.delete` 本身幂等，所以 `close` 与 `error` 先后触发也不会出错。

```js
const cleanup = () => {
  clearInterval(heartbeat);
  run.subscribers.delete(subscriber);
  console.error(`subscribers=${run.subscribers.size}`);
};
```

测试方法：建立三个连接再逐个断开，观察计数回落到 0；若不回落，说明只监听了其中一种关闭事件，或 `subscriber` 引用不是同一个函数。
:::

::: details 第 4 题 · WebSocket 推送与重连对比
服务端用 `ws` 的 `noServer` 加 `handleUpgrade`，事件直接 `ws.send(JSON.stringify({ event: "text_delta", data }))`；客户端在 `onmessage` 里按 `event` 分发。服务端结构和服务代码量与 SSE 相近。

差别在重连：`EventSource` 内置自动重连和 `Last-Event-ID`，WebSocket 要自己实现指数退避、重连后的游标补发，以及协议层 `ping/pong` 与业务心跳两套保活。因此“只收事件”的场景 SSE 更省事，双向高频交互才值得上 WebSocket。
:::

::: details 第 5 题 · 线上 SSE 卡住的原因
常见三类：一是反向代理缓冲（nginx `proxy_buffering`、缺少 `x-accel-buffering: no`），事件写进 Node 却攒在代理里；二是压缩或改写中间件（缺 `no-transform`）以及 CDN 缓存；三是空闲超时，长时间无数据被中间设备断开，而服务器没发 heartbeat。

另外 `flushHeaders()` 缺失会让响应头迟迟不到客户端。排查时用 `curl -N` 分别直连应用和经过代理，对比事件到达时间即可定位哪一层在缓冲。
:::

::: details 第 6 题 · 握手后仍要逐帧校验
WebSocket 握手只证明连接建立时的 cookie、Origin 合法，之后每条 `message` 都可能来自越权或被劫持的会话，所以每条消息仍要校验会话与权限，不能“握手成功就信任”。

大小限制防的是内存 DoS：单个帧可能是几十 MB 文本或二进制。示例中对 `isBinary` 或 `data.length > 64 * 1024` 直接 `ws.close(1009, "message too large")`，并拒绝把二进制帧当 JSON 解析。
:::


::: details 第 7 题 · 它给断点一个坐标

浏览器重连时会在请求头里带上 `Last-Event-ID`，服务端据此从该序号之后补发事件。没有 id，客户端只能重新开始，可能重复收到文本增量。

序号还可用于去重，避免重连后视图里出现两条相同消息。

:::

::: details 第 8 题 · 协议不同，责任方也不同

SSE 的自动重连是 `EventSource` 内置能力；WebSocket 只有 Upgrade 握手，没有标准重连语义，断线检测、退避、状态恢复都要应用自己实现。

把 SSE 的思维直接搬过来，常见后果是连接断了却没人重连，或重连后丢失了订阅。

:::


## 下一章

下一章把运行事件和 Session 历史写入 JSONL 或 SQLite，并讨论崩溃恢复与数据迁移。
