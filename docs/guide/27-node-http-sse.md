---
title: "第 27 章 HTTP、JSON API 与 SSE"
description: "用 Node 内置 `http` 模块实现 JSON API、请求体读取、错误响应和 Server-Sent Events。理解请求/响应生命周期后，全栈章节会把它扩展成带认证和 Agent 流式输出的服务。"
---

# 第 27 章 HTTP、JSON API 与 SSE

## 本章目标

用 Node 内置 `http` 模块实现 JSON API、请求体读取、错误响应和 Server-Sent Events。理解请求/响应生命周期后，全栈章节会把它扩展成带认证和 Agent 流式输出的服务。

## 前置知识

- 理解 `async/await` 和 `try/catch`。
- 知道 JSON 序列化与反序列化。
- 会用 `curl` 观察状态码和响应头。

## 关键术语

| 术语 | 含义 |
|---|---|
| 请求 | 客户端发来的方法、路径、头和可选请求体 |
| 响应 | 服务端返回的状态码、头和可选响应体 |
| 路由 | 根据方法和路径选择处理函数 |
| 状态码 | 表示请求结果类别的三位数字 |
| SSE | Server-Sent Events，服务端持续向客户端发送文本事件 |
| 帧 | SSE 中由一个空行分隔的一组字段 |

### 把 HTTP 服务器想成前台接待

普通 HTTP 请求像**一问一答**：客户端递上纸条（`request`），服务器回一张单子（`response`）就结束。SSE（Server-Sent Events）则像**对讲机**：一个请求保持打开，服务器持续往里说话。

| 概念 | 代码位置 | 新手容易忘的事 |
|---|---|---|
| 路由 | `request.url` | 它是相对路径，要配合 `new URL` 解析 |
| 请求体 | `for await (const chunk of req)` | 必须限制大小，否则客户端能撑爆内存 |
| 状态码 | `res.statusCode` | JSON 错误也要有合理状态码（400/404/500） |
| 响应头 | `res.setHeader` | 内容类型要对，SSE 是 `text/event-stream` |
| 连接关闭 | `req.on("close")` | 断开后要停止上游工作，别继续烧 token |

一句话：**HTTP 负责把字节送对地方，协议负责让浏览器知道该拿这些字节做什么。**

## 最小服务器

```js
import { createServer } from "node:http";

const server = createServer((request, response) => {
  response.writeHead(200, {
    "content-type": "text/plain; charset=utf-8",
  });
  response.end("hello\n");
});

server.listen(3000, "127.0.0.1", () => {
  console.log("http://127.0.0.1:3000");
});
```

请求对象是 `IncomingMessage`，响应对象是 `ServerResponse`。一次请求必须最终调用 `response.end()`。

可以把一次请求拆成固定的生命周期：

```mermaid
sequenceDiagram
    participant Client as 客户端
    participant Server as Node 服务器
    participant Handler as 路由处理函数
    Client->>Server: 请求行 + headers
    Client->>Server: 可选 body（分块）
    Server->>Handler: 调用 request 处理
    Handler->>Server: writeHead + write/end
    Server-->>Client: 响应头 + 响应体
    Note over Handler: 任何时候都可能抛错或断开
```

`request.url` 只包含路径和查询串，不包含协议、主机和端口。所以路由代码通常用 `new URL(request.url ?? "/", "http://localhost")` 解析路径；真正的公开 URL 还要结合反向代理和 `Host` 头，不能直接信任用户输入。

## 路由

```js
import { createServer } from "node:http";

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");

  if (request.method === "GET" && url.pathname === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
    return;
  }

  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: "not_found" }));
});

server.listen(3000);
```

`request.url` 只包含路径和查询字符串，不包含主机名。构造 `URL` 时需要一个 base，这里只是为了让解析成功。

## 读取 JSON 请求体

```js
async function readJsonBody(request, maxBytes = 1024 * 1024) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new Error("请求体过大");
    }
    chunks.push(chunk);
  }

  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  return JSON.parse(text);
}
```

必须设置大小限制。恶意客户端可以持续发送数据，使内存耗尽。

解析 JSON 后仍然不能信任字段。需要检查：

```js
function parsePrompt(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("message 必须是非空字符串");
  }
  return value;
}
```

## JSON 响应

```js
function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  response.end(body);
}
```

设置 `content-length` 不是强制要求，但可以让客户端知道完整大小。流式响应不能提前知道长度，使用 chunked 或显式流式编码。

## 统一错误处理

```js
try {
  const body = await readJsonBody(request);
  const message = parsePrompt(body.message);
  sendJson(response, 200, { message });
} catch (error) {
  const message = error instanceof Error ? error.message : "unknown error";
  sendJson(response, 400, { error: "bad_request", message });
}
```

不要把内部堆栈、API key、文件路径直接返回给客户端。服务端日志可以记录更多细节，但要避免把秘密写入日志。

## HTTP 状态码

常用：

- `200 OK`：成功。
- `201 Created`：创建成功。
- `204 No Content`：成功但没有响应体。
- `400 Bad Request`：请求格式或字段错误。
- `401 Unauthorized`：未认证。
- `403 Forbidden`：已认证但无权限。
- `404 Not Found`：资源不存在。
- `409 Conflict`：状态冲突。
- `413 Payload Too Large`：请求体过大。
- `429 Too Many Requests`：限流。
- `500 Internal Server Error`：服务端错误。
- `503 Service Unavailable`：暂时不可用。

状态码是协议的一部分，不要所有失败都返回 `200`。

## 关闭服务器

```js
const server = createServer(handler);

process.on("SIGTERM", () => {
  server.close((error) => {
    if (error) {
      console.error(error);
      process.exitCode = 1;
    }
  });
});
```

`server.close()` 停止接收新连接，并等待已有连接结束。长期连接、SSE 或 WebSocket 需要主动关闭，否则进程可能一直不退出。

## Server-Sent Events

SSE 是服务器到一个方向的事件流，基于普通 HTTP：

```text
event: text
data: {"delta":"hello"}

event: done
data: {"ok":true}

```

每个事件以空行结束。响应的 content type 是：

```text
text/event-stream
```

最小实现：

```js
import { createServer } from "node:http";

const server = createServer((request, response) => {
  if (request.url !== "/events") {
    response.writeHead(404).end();
    return;
  }

  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });

  const timer = setInterval(() => {
    response.write(`event: tick\n`);
    response.write(`data: ${JSON.stringify({ now: Date.now() })}\n\n`);
  }, 1000);

  request.on("close", () => {
    clearInterval(timer);
  });
});

server.listen(3000);
```

必须监听客户端断开并清理定时器。否则每个断开的连接都会留下一个定时器。

## SSE 字段

```text
event: message
id: 42
retry: 3000
data: first line
data: second line

```

- `event`：事件名。
- `id`：客户端重连时可携带的标识。
- `retry`：建议重连间隔。
- `data`：数据行；多行会合并并保留换行。

发送 JSON 时先 `JSON.stringify`，再按行处理换行。不要让未转义的用户输入插入 `\n\n`，否则会伪造事件边界。

## 客户端读取 SSE

浏览器有 `EventSource`。Node 可以用 `fetch` 读取流：

```js
const response = await fetch("http://127.0.0.1:3000/events");
const reader = response.body.getReader();
const decoder = new TextDecoder();
let buffer = "";

while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });

  let boundary = buffer.indexOf("\n\n");
  while (boundary !== -1) {
    const event = buffer.slice(0, boundary);
    buffer = buffer.slice(boundary + 2);
    console.log(event);
    boundary = buffer.indexOf("\n\n");
  }
}
```

这只是简化客户端，真实实现要处理 CRLF、`id`、重连、心跳和事件缓冲。Node 内置 `EventSource` 在较新版本可用，使用前检查目标版本。

## SSE 与 Agent 流

Typical Agent web flow:

```mermaid
sequenceDiagram
    participant B as Browser
    participant H as HTTP Server
    participant A as Agent Run
    B->>H: POST /api/runs
    H->>A: 创建 run
    H-->>B: 202 + runId
    B->>H: GET /api/runs/:id/events
    H-->>B: SSE 连接建立
    loop Agent 产生事件
        A-->>H: text_delta / tool_start / tool_end
        H-->>B: data: {...}
    end
    A-->>H: done
    H-->>B: data: {"type":"done"}
```

服务端把 Agent 事件转换成稳定的前端事件：

```json
{"type":"text_delta","delta":"hello"}
{"type":"tool_start","name":"read"}
{"type":"tool_end","name":"read","isError":false}
{"type":"done"}
```

不要让浏览器直接依赖所有内部事件。定义一个较小的协议，服务端负责过滤和脱敏。

## 超时与心跳

代理和浏览器可能关闭长时间无数据的连接。可以定期发送注释心跳：

```js
response.write(": keepalive\n\n");
```

以冒号开头的行是注释。心跳不能替代真正的任务事件，它只维持连接。

## 实验：带 JSON API 和 SSE 的服务

写一个文件 `/tmp/http-demo.mjs`：

```js
import { createServer } from "node:http";

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");

  if (request.method === "GET" && url.pathname === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
    return;
  }

  if (request.method === "GET" && url.pathname === "/events") {
    response.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
    });

    let count = 0;
    const timer = setInterval(() => {
      count += 1;
      response.write(`event: count\ndata: ${count}\n\n`);
      if (count === 3) {
        clearInterval(timer);
        response.end();
      }
    }, 500);

    request.on("close", () => clearInterval(timer));
    return;
  }

  response.writeHead(404).end();
});

server.listen(3000, "127.0.0.1");
```

运行：

```bash
node /tmp/http-demo.mjs
curl -i http://127.0.0.1:3000/health
curl -N http://127.0.0.1:3000/events
```

### SSE 客户端排错清单

1. 响应头必须是 `Content-Type: text/event-stream`，且不要启用压缩缓冲。
2. 每条事件以 `data:` 开头，以**空行**结束；只有换行没有空行，浏览器不会派发。
3. 用 `id:`、`event:`、`retry:` 可选字段实现重连与自定义事件；用 `: keep-alive` 注释行心跳。
4. 客户端断开（`req.close` / `aborted`）时，取消对应的 Agent 任务、移除监听器。
5. 不要把内部 Agent 事件原样发给浏览器：先映射成稳定的对外事件，过滤掉内部状态和敏感字段。

## 自测

1. 服务器为什么必须限制请求体大小？
2. `request.url` 为什么不能直接用于构造完整 URL？
3. SSE 事件之间如何分隔？
4. 客户端断开后，服务端需要清理什么？
5. 为什么不应把内部 Agent 事件原样暴露给浏览器？
6. SSE 为什么用 `data:` 前缀和空行分隔，而不是直接发原始 JSON 行？
7. 客户端断开后，服务端为什么必须取消对应的 Agent 任务？


### 参考答案

::: details 第 1 题 · 请求体大小上限
请求体是分块到达的流，`for await (const chunk of request)` 会不断把数据累积进内存。恶意或异常客户端可以持续发送、迟迟不结束，没有上限时单个连接就能耗尽进程内存。

所以 `readJsonBody` 带 `maxBytes`（示例为 1 MiB），累加 `size`，一超限就抛错并停止读取。服务端据此返回 `413 Payload Too Large` 或 `400`，而不是等整段读完。
:::

::: details 第 2 题 · `request.url` 的边界
`request.url` 只是请求行里的路径加查询串，例如 `/health?x=1`，不包含协议、主机和端口。`new URL(request.url ?? "/", "http://localhost")` 里的 base 仅为让解析成功，不代表服务真实对外地址。

公开 URL 还要结合 `Host` 头和反向代理配置，且这些值来自用户、不能直接信任。把内部 base 当公开地址，会生成错误的链接和重定向。
:::

::: details 第 3 题 · SSE 帧的分隔
每个事件以一个空行结束，空行就是帧边界。帧内逐行写 `event:`、`id:`、`retry:`、`data:`，多行 `data` 会合并并保留换行。

客户端按 `buffer.indexOf("\n\n")` 切分缓冲区。发送前要 `JSON.stringify`，并对用户输入里的换行做处理，否则未转义的 `\n\n` 会伪造出事件边界。
:::

::: details 第 4 题 · 断连后的清理
至少要清掉与这条连接绑定的定时器：`request.on("close", () => clearInterval(timer))`。否则每个断开的 SSE 连接都留下一个 `setInterval` 继续 `write`，造成监听器与定时器泄漏，进程也可能无法退出。

同理，其它挂在该请求上的监听器也要移除；关闭服务器时长期连接需要主动结束，`server.close()` 只停止接收新连接。
:::

::: details 第 5 题 · 为什么要收敛内部事件
内部 Agent 事件数量多、字段随实现变化，还可能带工具参数、文件路径、错误细节等敏感信息。浏览器直接依赖全部事件，一是内部重构就会破坏前端协议，二是脱敏无从下手。

正确做法是定义一个小而稳定的协议，例如 `text_delta`、`tool_start`、`tool_end`、`done`，由服务端负责过滤、转换和脱敏，再以 SSE `data` 发出。
:::

::: details 第 6 题 · 协议给未来留了位置

`data:` 前缀让协议能同时携带 `id:`（断点续传）、`event:`（自定义事件名）、`retry:`（重连时间）和 `:` 注释（心跳），而原始 JSON 行没有这些位置。

空行作为事件边界，是为了让多行 `data:` 能组成一条事件，也让浏览器 `EventSource` 能可靠切分；直接按行发 JSON 会与这些能力冲突。

:::

::: details 第 7 题 · 没有接收者的结果就是浪费

客户端断开后继续跑 Agent，模型调用和工具仍在计费、文件可能继续被修改，而结果无人接收；监听器、定时器、子进程也会堆积。

正确做法是把 `request.signal` 透传给 Agent 调用，收到 `abort` 后取消流、关闭工具、清理订阅，再让请求处理函数结束。

:::
## 练习

1. 给最小服务器增加 `/health` 和 404 两条路径，用 `curl -i` 检查状态码和响应头。
2. 实现一个只接受 JSON 的 `POST /echo`，限制请求体大小为 64 KiB。
3. 让处理函数抛错，确认响应不会一直挂起，并返回稳定的 JSON 错误。
4. 用 `curl -N` 读取 SSE，观察空行如何分隔事件。
5. 在客户端中途断开时，打印 `request` 的 `close` 和 `aborted` 事件，确认定时器被清理。

## 在 Pi 中继续观察

Pi 本身主要不是 HTTP 服务，但 `packages/chord/src/node/http/` 和 `apps/p4` 提供了 HTTP 与流式界面案例。RPC 的 JSONL 流与 SSE 有相似问题：帧边界、背压、错误和关闭。

下一章：[第 28 章 AbortSignal 与资源释放](28-node-abort-signals.md)。
