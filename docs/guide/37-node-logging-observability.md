---
title: "第 37 章 Node 日志与可观测性"
description: "`console.log` 能调试单机脚本，但不足以支撑 HTTP 服务、Worker、子进程和 Agent 请求。本章讲三件更实用的事：结构化日志：让日志可以被机器检索；关联 ID：把一次请求跨 HTTP、Agent、工具和子进程串起来；…"
---

# 第 37 章 Node 日志与可观测性

## 本章目标

`console.log` 能调试单机脚本，但不足以支撑 HTTP 服务、Worker、子进程和 Agent 请求。本章讲三件更实用的事：

1. 结构化日志：让日志可以被机器检索。
2. 关联 ID：把一次请求跨 HTTP、Agent、工具和子进程串起来。
3. 日志分级：知道什么该记录，什么不该记录。

第 68 章会讲 Pi 的显式 telemetry 契约；本章先讲所有 Node 服务都离不开的日志基础。

## 前置知识

先读第 20、21、27、36 章。理解 stdout、stderr、HTTP 请求和错误对象。

## 关键术语

| 术语 | 含义 |
|---|---|
| 结构化日志 | 以 JSON 等格式输出字段，而不是纯文本句子 |
| requestId | 标识一次外部请求 |
| traceId | 标识一条跨服务调用链 |
| spanId | 标识调用链中的一段操作 |
| level | 日志严重程度 |
| sink | 日志输出目的地 |
| redaction | 输出前移除敏感字段 |

### 日志像飞机的黑匣子

好的日志不是“打印一堆文字”，而是**事后能还原现场的结构化记录**：

| 概念 | 类比 | 在日志里 |
|---|---|---|
| 结构化字段 | 统一表格填写 | `level`、`event`、`requestId`、耗时 |
| 关联 ID | 航班号 | 一次请求跨 HTTP、Agent、工具、子进程都用同一个 ID |
| 分级 | 严重度标签 | debug/info/warn/error，按需过滤 |
| 时间记录 | 飞行时间轴 | 记录开始与耗时，而不只记“发生了” |

RPC 模式下 stdout 是**协议通道**，普通日志写到 stdout 会污染 JSON-RPC 帧；日志必须走 stderr 或文件。

## 为什么 `console.log` 不够

普通日志：

```text
模型请求失败: timeout
```

问题：

- 不知道属于哪个用户请求。
- 不知道用了哪个模型和工具。
- 不知道发生在哪个进程。
- 无法稳定搜索某个字段。
- 多进程交错后难以还原顺序。

结构化日志：

```json
{
  "time": "2026-12-11T10:00:00.000Z",
  "level": "error",
  "message": "model request failed",
  "requestId": "req_01J...",
  "provider": "openai",
  "model": "gpt-5",
  "durationMs": 30001,
  "errorCode": "TIMEOUT"
}
```

这样的日志可以直接按 `requestId`、`provider` 或 `errorCode` 查询。

## 最小结构化 logger

不需要第三方库也能开始：

```js
function log(level, message, fields = {}) {
  const record = {
    time: new Date().toISOString(),
    level,
    message,
    ...fields
  };

  const line = JSON.stringify(record);
  if (level === "error" || level === "warn") {
    process.stderr.write(`${line}\n`);
  } else {
    process.stdout.write(`${line}\n`);
  }
}
```

使用：

```js
log("info", "agent turn started", {
  requestId,
  sessionId,
  model: "gpt-5"
});
```

为什么 error 走 stderr：很多部署平台会分开收集标准输出和错误输出，也便于在终端里过滤。

## stdout 协议不能被污染

RPC 模式使用 stdout 传输 JSONL 协议。此时任何普通 `console.log` 都会变成协议噪声。

错误做法：

```js
console.log("收到 prompt");
process.stdout.write(JSON.stringify(response) + "\n");
```

外部调用方会读到一行无法解析的日志。

正确做法：

- stdout 只写协议记录。
- 诊断日志写 stderr。
- 或使用独立日志文件。

第 61 章的 RPC 和第 85 章的故障排查都会反复用到这条规则。

## 关联 ID 怎样传递

一次全栈 Agent 请求可能经过：

```mermaid
flowchart LR
    Client["浏览器"] -->|requestId| HTTP["HTTP Server"]
    HTTP -->|requestId| Session["AgentSession"]
    Session -->|requestId| Provider["Provider 请求"]
    Session -->|requestId| Tool["工具执行"]
    Tool -->|requestId| Worker["Worker / 子进程"]
```

最小实现方式：

```js
import { randomUUID } from "node:crypto";

function createRequestId() {
  return `req_${randomUUID()}`;
}
```

HTTP 入口生成 ID，放进响应头：

```js
const requestId = request.headers["x-request-id"] ?? createRequestId();
response.setHeader("x-request-id", requestId);
```

后续调用都显式传递它。不要依赖全局单例，因为同一进程里可能同时处理多个请求。

## 子进程的日志

用 `spawn` 启动工具时，子进程 stdout/stderr 是流：

```js
const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });

child.stdout.on("data", (chunk) => {
  log("info", "child stdout", {
    requestId,
    chunk: chunk.toString("utf8").slice(0, 2000)
  });
});
```

注意三点：

1. 输出要限长，避免日志把自己撑爆。
2. chunk 不等于完整一行，跨 chunk 的行需要缓冲。
3. 子进程退出后要确认流已经结束，否则可能丢失尾部日志。

如果子进程本身支持结构化 JSONL，优先按行解析再转发。

## 日志级别如何使用

| 级别 | 使用场景 | 例子 |
|---|---|---|
| debug | 开发期细节 | 进入某个内部函数、上下文长度 |
| info | 正常业务事件 | session 创建、模型请求开始 |
| warn | 可恢复异常 | 重试、降级、配置缺失但可用默认值 |
| error | 明确的失败 | 工具失败、provider 请求失败 |
| fatal | 进程无法继续 | 监听端口失败、关键存储不可用 |

不要把每个函数入口都写成 info。日志太多会让真正的问题消失。

## 记录时间，而不只记录事件

Agent 系统最常见问题之一是“慢”。至少记录这些跨度：

```js
const startedAt = Date.now();

try {
  await callProvider();
  log("info", "provider completed", {
    requestId,
    durationMs: Date.now() - startedAt
  });
} catch (error) {
  log("error", "provider failed", {
    requestId,
    durationMs: Date.now() - startedAt,
    errorCode: error.code ?? "UNKNOWN"
  });
  throw error;
}
```

更系统的 parent/child span 见第 68 章。这里先养成记录 `durationMs` 的习惯。

### 一条好日志的五个字段

最小可用模板：时间戳、级别、关联 ID、事件名、关键参数（已脱敏）。例如：

`{"ts":"...","level":"info","requestId":"r-42","event":"tool.call","tool":"read","ms":12}`

写之前问三件事：

1. 这条日志能帮我回答哪个具体问题？（不是“也许有用”就记）
2. 参数里有没有密钥、token、完整 Prompt、用户隐私？（有就脱敏或只记摘要）
3. 同一请求的上下游能不能用关联 ID 串起来？（不能就补上传递）

时间记录优于事件计数：“工具调用花了 800ms”比“工具被调用了”有用得多。

## 必须脱敏的字段

永远不要原样写入日志：

- API key、token、cookie、Authorization header。
- 完整用户隐私文本。
- 凭据文件内容。
- 私钥、签名材料。
- 内部网络拓扑细节。

脱敏示例：

```js
function redactHeaders(headers) {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name.toLowerCase(),
      name.toLowerCase() === "authorization" ? "[redacted]" : value
    ])
  );
}
```

工具输出也要谨慎。一个读取 `.env` 的工具如果把结果记录到日志，风险不比打印密钥低。

## 日志与错误对象的关系

错误对象适合保留内部上下文；日志负责把它变成可检索记录，API 响应负责把它变成对客户端安全的提示。

```text
Error 对象
  ├─ 日志：code、stack、requestId、内部上下文
  ├─ API：code、安全 message
  └─ 用户 UI：简短建议和重试入口
```

第 36 章定义的 `code` 和 `retryable` 在这里会反复使用。

## 实验：追踪一次失败的工具调用

给假 Agent 加上日志，至少输出五条：

1. `agent turn started`
2. `tool call received`
3. `tool validation failed`
4. `tool result appended`
5. `agent turn completed`

每条都带相同 `requestId`。完成后用下面命令过滤：

```bash
node main.js 2>&1 | rg 'req_'
```

完成标准：只靠日志就能说出工具失败发生在哪一步、是否回填了 tool result、整个 turn 是否完成。

## 自测

1. 为什么 RPC 模式下不能把普通日志写到 stdout？
2. `requestId` 为什么不能放在全局变量里供所有请求共享？
3. 哪些日志级别适合“provider 超时后自动重试”？
4. 子进程日志为什么要限制 chunk 长度？
5. API 响应、内部日志和工具结果中的错误信息为什么不能完全相同？
6. 关联 ID 为什么要跨 HTTP、Agent、工具和子进程一路传递？
7. 为什么日志事件要有稳定的 `event` 字段，而不是自由文本？



### 参考答案

::: details 第 1 题 · stdout 为什么不能写日志
RPC 模式下 stdout 承载的是 **JSONL 协议本身**，调用方按行解析。此时 `console.log("收到 prompt")` 会混进协议流，外部读到一行无法解析的内容，整条 RPC 通道就断了。

规则因此很硬：stdout 只写协议记录，诊断日志写 stderr，或写入独立日志文件。最小 logger 也遵循同一取向——`error` / `warn` 走 `process.stderr`，其余走 stdout；在 RPC 模式下连 info 也应改道 stderr。第 61 章的 RPC 和第 85 章的故障排查都会重复这条约束。
:::

::: details 第 2 题 · requestId 为什么不能全局共享
因为**同一进程会同时处理多个请求**。如果把 `requestId` 放在模块级变量里，并发请求会互相覆盖：A 请求的日志被标成 B 的 ID，排查时整条链路错位，而且这种错误只在并发下出现，本地单请求测试完全看不出来。

正确做法是显式传递：HTTP 入口读取 `x-request-id` 或 `createRequestId()` 生成，写回响应头，然后作为参数一路传到 `AgentSession`、Provider 请求、工具执行和子进程。想避免层层传参可以用 `AsyncLocalStorage` 这类按异步上下文隔离的机制，但仍不是全局单例。
:::

::: details 第 3 题 · 重试场景该用什么级别
分级看“这次失败是否已经被处理”：

- `warn` 记录每一次**可恢复异常**：provider 超时、429、降级到备用模型。它提醒你“这里出过问题”，但不该触发告警。
- `info` 记录重试后成功，例如 `provider completed` 带 `durationMs` 和 `retryCount`，说明链路最终正常。
- `error` 只在重试耗尽、本次请求确实失败时使用。

`debug` 适合放尝试细节（第几次重试、退避毫秒），开发期打开即可。若每次重试都写成 error，告警会被噪声淹没。
:::

::: details 第 4 题 · 子进程日志为什么要限长
子进程输出是不可控的：一条命令可能打印几万行，或吐出整个文件内容。不限长会有三个后果：日志体积暴涨、写入阻塞拖慢主流程、以及敏感内容被完整落盘。

因此模板里写 `chunk.toString("utf8").slice(0, 2000)`。另外两点同样重要：chunk 边界不等于行边界，按行解析要先缓冲；子进程退出后要确认 stdout/stderr 流已 `end`，否则尾部日志会丢。若子进程本身输出结构化 JSONL，优先按行解析再转发，而不是当纯文本切片。
:::

::: details 第 5 题 · 三处错误信息为何要不同
同一个错误在三个位置承担不同职责：

- **内部日志**：保留 `code`、`stack`、`requestId` 和原始上下文，供定位问题。
- **API 响应**：只给 `code` 和对客户端安全的 `message`，绝不带 stack、绝对路径、请求头或凭据。
- **工具结果**：给模型可执行的修正方向，例如“path 必须是非空字符串，请检查参数后重试”。

如果三处完全相同，要么把内部细节泄漏给外部，要么让调用方拿到无法程序化判断的字符串。分层的价值正是：内部可诊断、外部可修正、秘密不外泄。
:::

::: details 第 6 题 · 没有 ID 就无法拼出时间线

一次请求会穿过很多层：HTTP handler → Agent Loop → 工具 → 子进程 → Provider。每层单独看都正常，出问题时却没法判断是谁拖慢了谁。

携带同一个 `requestId`，就能用一条命令把所有相关日志筛出来，按时间排序还原完整链路。全局共享一个变量行不通——并发请求会互相覆盖。

:::

::: details 第 7 题 · 机器要能检索

自由文本（`读取文件成功` / `成功读取文件` / `file read ok`）人看着都懂，机器却要写正则去猜。稳定的 `event` 字段让日志可以直接过滤、统计、告警。

同时把可变信息放进其他字段（路径、耗时、工具名），事件名只描述“发生了什么”。这也是结构化日志相对 `console.log` 的核心价值。

:::
## 下一章

第 40 章进入 Agent 原理。前面的 JavaScript、Node、模块、校验和日志能力，会在 LLM 消息、工具调用和 Agent Loop 中组合起来。
