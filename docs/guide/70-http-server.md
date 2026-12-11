---
title: "第 70 章 用 Node 写 HTTP 服务"
description: "第 27 章已经见过最小 HTTP 服务器和 SSE。本章把那些片段扩展成一个结构清楚、能处理 JSON、错误和关闭信号的 Web 服务。读完后你应当能：…"
---

# 第 70 章 用 Node 写 HTTP 服务

## 本章目标

第 27 章已经见过最小 HTTP 服务器和 SSE。本章把那些片段扩展成一个结构清楚、能处理 JSON、错误和关闭信号的 Web 服务。读完后你应当能：

- 解释 `IncomingMessage` 和 `ServerResponse` 在请求生命周期中的位置。
- 正确读取查询参数、请求头和请求体。
- 用路由分派请求，并给出稳定的状态码和 JSON 错误。
- 限制请求体大小，处理超时和客户端断开。
- 区分“停止接收新连接”和“强制杀死进程”。
- 写一个可以继续进行全栈实战的单文件服务。

## 前置知识

建议先读第 15、16、20、22、27、28 章。需要知道 Promise、`async/await`、`Buffer`、Stream 和 `AbortSignal`。

## 先建立心智模型

`node:http` 不是把请求交给一个长期运行的“请求对象”。服务器每收到一个连接，就创建请求对象和响应对象；一次请求最终必须结束响应。请求体是流，响应体也是流。

```mermaid
flowchart TD
    Listen["server.listen()"] --> Accept["接受 TCP 连接"]
    Accept --> Parse["Node 解析 HTTP 报文"]
    Parse --> Request["request 事件<br/>IncomingMessage"]
    Request --> Handler["应用 handler"]
    Handler --> Route{"匹配路由?"}
    Route -->|否| NotFound["404 / 405"]
    Route -->|是| ReadBody["读取并校验请求体"]
    ReadBody --> Work["业务逻辑"]
    Work --> Response["writeHead + write/end"]
    NotFound --> Response
    Response --> KeepAlive{"keep-alive?"}
    KeepAlive -->|是| Next["等待同一连接的下一个请求"]
    KeepAlive -->|否| Close["关闭 TCP 连接"]
    Next --> Request
```

`request.url` 只包含路径和查询字符串，例如 `/runs?limit=10`。主机名在 `request.headers.host` 或反向代理的转发头里。不要直接相信转发头，详见第 77 章。

## 一个可扩展的单文件服务器

下面的服务有健康检查、创建运行、读取运行三个接口。它把运行保存在内存里，目的是学习 HTTP，不是生产持久化。

```js
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

const runs = new Map();
const MAX_BODY_BYTES = 64 * 1024;

function sendJson(response, status, data, headers = {}) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    ...headers,
  });
  response.end(body);
}

async function readJson(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw Object.assign(new Error("request body too large"), {
        status: 413,
        code: "payload_too_large",
      });
    }
    chunks.push(chunk);
  }

  if (size === 0) return {};

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("request body is not valid JSON"), {
      status: 400,
      code: "invalid_json",
    });
  }
}

function parsePrompt(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw Object.assign(new Error("message must be a non-empty string"), {
      status: 400,
      code: "invalid_message",
    });
  }
  return value.trim();
}

async function handleRequest(request, response) {
  const url = new URL(request.url ?? "/", "http://localhost");

  if (request.method === "GET" && url.pathname === "/health") {
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/runs") {
    if (request.method !== "POST") {
      sendJson(response, 405, { error: "method_not_allowed" }, {
        allow: "POST",
      });
      return;
    }

    const body = await readJson(request);
    const message = parsePrompt(body.message);
    const id = randomUUID();
    const run = { id, message, state: "queued", createdAt: Date.now() };
    runs.set(id, run);

    sendJson(response, 202, {
      id,
      state: run.state,
      location: `/api/runs/${id}`,
    });
    return;
  }

  const match = /^\/api\/runs\/([0-9a-f-]+)$/.exec(url.pathname);
  if (match && request.method === "GET") {
    const run = runs.get(match[1]);
    if (!run) {
      sendJson(response, 404, { error: "not_found" });
      return;
    }
    sendJson(response, 200, run);
    return;
  }

  sendJson(response, 404, { error: "not_found" });
}

const server = createServer((request, response) => {
  handleRequest(request, response).catch((error) => {
    if (response.headersSent) {
      response.destroy(error);
      return;
    }

    const status = Number.isInteger(error?.status) ? error.status : 500;
    const code = typeof error?.code === "string" ? error.code : "internal_error";
    const message = status >= 500 ? "internal server error" : error.message;

    if (status >= 500) console.error(error);
    sendJson(response, status, { error: code, message });
  });
});

server.headersTimeout = 10_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;

server.listen(3000, "127.0.0.1", () => {
  console.log("http://127.0.0.1:3000");
});
```

这段代码有几个值得单独理解的点。

### 一个请求的一生

| 阶段 | 对象/动作 | 常见坑 |
|---|---|---|
| 建连 | TCP socket → `request` 事件 | 把请求当长期对象 |
| 解析 | `IncomingMessage` | 假设 body 一次性到齐 |
| 路由 | `new URL(request.url, base)` | 自己用字符串切路径，漏查询串 |
| 读写 | request/response 都是流 | 被背压拖垮 |
| 收尾 | `response.end()` | 写两次响应或忘记结束 |

响应体是流，不是“一次赋值”。每个请求最终必须结束一次响应；提前返回错误后就不要再继续往下写。

### 为什么用 `new URL(request.url, base)`

`request.url` 是相对路径。给它一个 base，Node 才能解析路径和查询参数：

```js
const url = new URL("/api/runs?limit=5", "http://localhost");
console.log(url.pathname);          // /api/runs
console.log(url.searchParams.get("limit")); // 5
```

base 不代表真实主机，只是给解析器一个合法基准。真实主机应从经过验证的配置或可信代理信息中获得。

### 为什么先检查 method

路径存在但方法不对，应返回 `405 Method Not Allowed`，并带 `Allow` 响应头；路径不存在才是 `404 Not Found`。客户端库、监控和缓存都依赖这些差异。

### 为什么要限制请求体

`for await (const chunk of request)` 会持续接收客户端发来的字节。没有上限时，一个恶意请求可以耗尽内存。生产环境还应在反向代理层限制请求体，但应用内部仍要有自己的上限。

### 为什么响应不能写两次

`writeHead()` 一旦发送了状态行，就不能再调用它。异步 handler 中如果已经流式输出一部分，后面发生错误时只能 `response.destroy(error)`，或者发送协议允许的错误事件。不要在 `headersSent` 后继续写一个普通 JSON 错误。

## JSON 响应的细节

`Content-Type: application/json; charset=utf-8` 告诉客户端如何解释字节。`Content-Length` 是字节数，不是字符串长度：

```js
"content-length": Buffer.byteLength(body)
```

中文一个字符可能对应多个 UTF-8 字节，用 `body.length` 会得到错误值。对于流式响应不知道总长度时，不要伪造长度，交给 chunked transfer 或连接关闭来界定。

## 路由的演进方式

三个接口可以用 `if/else` 写完。接口变多后，建议把“匹配”和“处理”分开：

```js
const routes = [
  {
    method: "GET",
    pattern: /^\/api\/runs\/([0-9a-f-]+)$/,
    async handle(request, response, match) {
      const run = runs.get(match[1]);
      if (!run) return sendJson(response, 404, { error: "not_found" });
      sendJson(response, 200, run);
    },
  },
];

async function dispatch(request, response) {
  const url = new URL(request.url ?? "/", "http://localhost");
  const pathMatched = routes.filter((route) => route.pattern.test(url.pathname));

  if (pathMatched.length === 0) {
    return sendJson(response, 404, { error: "not_found" });
  }

  const route = pathMatched.find((candidate) => candidate.method === request.method);
  if (!route) {
    return sendJson(response, 405, { error: "method_not_allowed" }, {
      allow: pathMatched.map((candidate) => candidate.method).join(", "),
    });
  }

  return route.handle(request, response, route.pattern.exec(url.pathname));
}
```

```mermaid
flowchart LR
    URL["pathname"] --> Match["路径匹配"]
    Match -->|零个| E404["404"]
    Match -->|一个或多个| Method["方法匹配"]
    Method -->|无| E405["405 + Allow"]
    Method -->|有| Params["提取参数"]
    Params --> Handler["handler"]
```

更复杂的项目会使用成熟路由库。理解上述分派过程后，路由库只是帮你处理参数、通配符和中间件。

## 错误响应怎么设计

客户端需要稳定的机器可读字段，而不是一段可能变化的英文：

```json
{
  "error": "invalid_message",
  "message": "message must be a non-empty string"
}
```

- `error` 用于程序判断，保持稳定。
- `message` 用于开发者和用户理解，可以调整。
- `500` 不要把堆栈、SQL、文件路径或密钥返回给客户端。
- 记录日志时使用请求 ID，便于把客户端错误和服务端日志关联起来。

常见状态码：

| 状态码 | 含义 |
|---|---|
| `200` | 请求成功 |
| `201` | 创建了新资源 |
| `202` | 已接受，稍后异步处理 |
| `204` | 成功，没有响应体 |
| `400` | 请求格式或字段错误 |
| `401` | 未认证 |
| `403` | 已认证但没有权限 |
| `404` | 资源不存在 |
| `405` | 路径存在，方法不允许 |
| `409` | 状态冲突 |
| `413` | 请求体过大 |
| `429` | 请求过多 |
| `500` | 服务端内部错误 |

## 超时、连接与背压

HTTP 服务不只要处理“正常的一次请求”。还要处理慢客户端、半开连接和长期连接。

- `headersTimeout`：接收完整请求头的时间上限。
- `requestTimeout`：接收整个请求的时间上限。
- `keepAliveTimeout`：空闲 keep-alive 连接保留多久。
- `server.maxRequestsPerSocket`：一个连接最多处理多少请求，可减少连接长期占用。

响应的 `response.write()` 返回 `false` 时，表示内核或客户端消费不过来。此时应等待 `drain`，而不是无限写：

```js
function writeWithBackpressure(response, chunk) {
  if (response.write(chunk)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    response.once("drain", resolve);
    response.once("error", reject);
  });
}
```

对小型 JSON 响应通常无需手动管理；对 SSE 大流量、文件下载和 WebSocket 才更重要。

## 优雅关闭

`server.close()` 的含义是停止接收新连接，等待已有连接结束。它不会自动结束 SSE、WebSocket、定时器或后台任务。

```mermaid
sequenceDiagram
    participant OS as 操作系统
    participant S as HTTP server
    participant C as 客户端
    participant T as 后台任务

    OS->>S: SIGTERM
    S->>S: 标记 shutting down
    S->>S: server.close()
    S-->>C: 不再接受新连接
    S->>S: 关闭空闲 keep-alive 连接
    S-->>C: 进行中的普通请求继续完成
    S->>T: 取消或等待后台任务
    alt 在宽限期内完成
        T-->>S: 已完成
        S-->>OS: event loop 清空，进程退出
    else 超过宽限期
        S->>S: closeAllConnections()
        S-->>OS: 强制结束剩余连接
    end
```

一个可读的关闭实现：

```js
let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) {
    console.error(`${signal} again: forcing exit`);
    process.exit(1);
  }
  shuttingDown = true;

  // 应用自己的长期连接和后台任务也要在这里停止。
  for (const run of runs.values()) run.abortController?.abort();

  server.close((error) => {
    if (error) {
      console.error(error);
      process.exitCode = 1;
    }
  });

  server.closeIdleConnections();

  const force = setTimeout(() => {
    server.closeAllConnections();
    process.exitCode = 1;
  }, 10_000);
  force.unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
```

`force.unref()` 让这个定时器本身不会阻止进程退出。真正有 SSE 或 WebSocket 时，应主动向客户端发送关闭帧或结束事件，不能只依赖 HTTP 连接关闭。

## 用 curl 验证

```bash
curl -i http://127.0.0.1:3000/health

curl -i -X POST http://127.0.0.1:3000/api/runs \
  -H 'content-type: application/json' \
  --data '{"message":"hello"}'

curl -i -X POST http://127.0.0.1:3000/api/runs \
  -H 'content-type: application/json' \
  --data '{"message":""}'
```

应当分别观察状态行、`content-type`、`content-length` 和响应体。不要只看浏览器页面“有没有显示”。

### 优雅关闭不是 `kill`

`server.close()` 只是停止接新连接并等待已有连接结束。SSE、WebSocket、定时器和后台任务不会自动结束，需要显式关闭并设上限。

`headersTimeout`、`requestTimeout`、`keepAliveTimeout` 各自管一段等待，不要用一个超时解决所有问题。`response.write()` 返回 `false` 时表示对端消费不过来，应等 `drain` 再写。

`curl -i` 看状态码与响应头，`curl -N` 关闭缓冲看流式输出，是验证服务行为最直接的手段。

## 常见误解

1. “服务器返回了 `200` 就代表业务成功”。协议成功和业务失败是两件事，错误应使用合适状态码。
2. “`request.url` 包含完整 URL”。它通常只有路径和查询字符串。
3. “`server.close()` 会立刻终止所有连接”。它只是停止接收新连接并等待。
4. “请求体已经解析成 JSON，所以字段可信”。JSON 只证明语法合法，不证明类型、长度和权限正确。
5. “Node 服务没有框架就不能路由”。可以，只需明确匹配、方法和错误边界。

## 自测与练习

1. 给 `/api/runs` 增加 `GET` 列表接口，支持 `limit` 查询参数并限制最大值为 100。
2. 请求体超过限制时返回 `413`，验证客户端确实收到 JSON 错误。
3. 为每个请求生成 `request-id`，同时写入响应头和错误日志。
4. 让一个 handler 故意抛错，观察 `headersSent` 前后的行为差别。
5. 用 `curl` 发一个不完整的 JSON，确认返回 `400 invalid_json` 而不是 `500`。
6. 解释为什么 SSE 和 WebSocket 会让 `server.close()` 长时间不返回。

7. `response.write()` 返回 `false` 后继续无限写会发生什么？
8. 为什么调用了 `server.close()`，SSE 连接还可能存在？

### 参考答案

::: details 第 1 题 · 列表接口与 limit 上限
在 `/api/runs` 分支里先按方法分派：`POST` 走原来的创建逻辑，`GET` 返回列表，其他方法回 `405` 并带 `Allow: GET, POST`。

```js
const raw = Number(url.searchParams.get("limit") ?? 20);
const limit = Math.min(Math.max(Number.isFinite(raw) ? raw : 20, 1), 100);
sendJson(response, 200, { items: [...runs.values()].slice(0, limit) });
```

验证：`curl -i 'http://127.0.0.1:3000/api/runs?limit=1000'` 最多返回 100 条；`limit=abc` 落到默认值；`PUT` 得到 `405` 和 `allow` 头。注意 `Number("abc")` 是 `NaN`，必须兜底。
:::

::: details 第 2 题 · 413 与错误映射
`readJson()` 在累计 `size > MAX_BODY_BYTES` 时抛出带 `status: 413`、`code: "payload_too_large"` 的错误，外层 `catch` 读取 `error.status` 与 `error.code`，用 `sendJson` 返回结构化 JSON，而不是让异常冒泡成连接重置。

验证时用大请求体：

```bash
node -e 'process.stdout.write(JSON.stringify({message:"x".repeat(70000)}))' > /tmp/big.json
curl -i -X POST http://127.0.0.1:3000/api/runs \
  -H 'content-type: application/json' --data-binary @/tmp/big.json
```

应看到 `413`、`content-type: application/json` 和 `payload_too_large`。生产环境还应在反向代理层限制请求体，但应用内部的上限不能省。
:::

::: details 第 3 题 · request-id 贯穿日志
在 `handleRequest` 入口生成 `const requestId = randomUUID()`，把它放进响应头，并在错误路径写入同一 ID：

```js
const requestId = randomUUID();
response.setHeader("x-request-id", requestId);
// ...
console.error(JSON.stringify({ requestId, status, error: error.name }));
sendJson(response, status, { error: code, message });
```

关键是同一个值既返回给客户端，又进入服务端日志，用户报错时可以用它检索。`sendJson` 会 `writeHead`，所以要在它之前 `setHeader`，或把 `x-request-id` 作为 `headers` 参数传入。
:::

::: details 第 4 题 · headersSent 前后的差别
`headersSent === false` 时还没有发送状态行，`catch` 可以调用 `sendJson(response, 500, { error, message })`，客户端收到完整 JSON 错误。

一旦 `headersSent === true`（例如已经 `writeHead` 或流式写出部分内容），再 `writeHead` 会抛错，也不能再写一个普通 JSON 错误；正确做法是 `response.destroy(error)` 中断连接，或发送协议允许的错误事件。观察方法：让 handler 先写一小段再抛错，客户端会看到连接被中止而不是合法的 500 响应。这就是为什么错误处理要先判断 `headersSent`。
:::

::: details 第 5 题 · 400 与 500 的分界
`readJson()` 在 `JSON.parse` 失败时抛出 `status: 400`、`code: "invalid_json"` 的错误；外层 catch 用 `Number.isInteger(error.status) ? error.status : 500` 取状态码，所以它是客户端错误，返回 400，且 `message` 可以原样给出。

```bash
curl -i -X POST http://127.0.0.1:3000/api/runs \
  -H 'content-type: application/json' \
  --data '{"message":'
```

应得到 `400` 和 `{"error":"invalid_json",...}`。如果它变成 500，说明错误没有携带 `status`，或 catch 把所有异常都当成内部错误；这会让客户端无法区分“请求写错了”和“服务端坏了”。
:::

::: details 第 6 题 · 长连接阻塞 close
`server.close()` 的语义是停止接受新连接，并等待已有连接自然结束；它不会主动结束 SSE、WebSocket、定时器或后台任务。

SSE 和 WebSocket 是长期连接，只要客户端不关闭、服务端也不发结束信号，连接就一直占用，回调永远不触发，`close()` 自然长时间不返回。正确关闭要：先标记 shutting down、`server.close()`、`server.closeIdleConnections()`，主动向 SSE/WebSocket 发送结束事件或关闭帧，取消后台 run，再用宽限期定时器兜底调用 `closeAllConnections()`；定时器要 `unref()`，避免自己阻止进程退出。
:::


::: details 第 7 题 · 内存被拖住

返回 `false` 说明内核缓冲区或客户端消费不过来，数据被缓存在 Node 进程内存里。继续写会让缓冲无限增长，最终拖垮服务。

正确做法是暂停生产，等 `drain` 事件再继续，或让上游流自己处理背压。

:::

::: details 第 8 题 · close 只停新连接

`server.close()` 等待已有连接自然结束，而 SSE 是刻意长期打开的响应。除非主动 `response.end()` 或关闭底层 socket，它会一直挂着，进程也不会退出。

优雅关闭要遍历并结束所有长连接，再给一个兜底超时强制退出。

:::


## 下一章

下一章开始加入身份和权限：API key、cookie session、CSRF、输入校验和限流。
