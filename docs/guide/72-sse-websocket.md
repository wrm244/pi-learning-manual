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

## 下一章

下一章把运行事件和 Session 历史写入 JSONL 或 SQLite，并讨论崩溃恢复与数据迁移。
