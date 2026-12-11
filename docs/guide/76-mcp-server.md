---
title: "第 76 章 编写 MCP Server"
description: "第 58 章从 Pi 的角度解释了 MCP Client。本章换到另一边：一个 MCP Server 如何接收 JSON-RPC 消息、声明工具、执行调用并把结果返回给客户端说清 MCP Client、Server、…"
---

# 第 76 章 编写 MCP Server

## 本章目标

第 58 章从 Pi 的角度解释了 MCP Client。本章换到另一边：一个 MCP Server 如何接收 JSON-RPC 消息、声明工具、执行调用并把结果返回给客户端。

读完后你应当能：

- 说清 MCP Client、Server、transport 和 JSON-RPC 的职责边界。
- 理解 `initialize`、`notifications/initialized`、`tools/list` 和 `tools/call`。
- 用 Node.js 写一个最小 stdio MCP Server。
- 区分协议错误和工具执行失败。
- 用 `@earendil-works/pi-mcp` 的 `McpClient` 测试自己的 Server。
- 识别 stdio 子进程、远程 HTTP、输入校验和日志泄露的安全风险。

## 前置知识

建议先读第 14、16、20、25、27、41、58 章。你需要知道 ESM、`async/await`、JSON、Stream、子进程和工具调用。

## 关键术语

| 术语 | 含义 |
|---|---|
| MCP | Model Context Protocol，Agent 与外部能力之间的协议 |
| JSON-RPC | 用 JSON 表达请求、响应和通知的远程调用格式 |
| transport | 承载 JSON-RPC 消息的通道，例如 stdio 或 Streamable HTTP |
| client | 发起请求、管理连接的一端，例如 Pi 的 `McpClient` |
| server | 接收请求、提供 tools 和 resources 的一端 |
| notification | 没有 `id`、不需要响应的 JSON-RPC 消息 |
| tool result | `tools/call` 返回给客户端的内容 |

## 先纠正一个包边界

`packages/mcp` 是 MCP **客户端**：

```text
packages/mcp/
packages/mcp/src/client.ts
packages/mcp/src/transports/stdio.ts
packages/mcp/src/transports/streamable-http.ts
packages/mcp/README.md
```

它没有导出一套“Pi 官方 MCP Server SDK”。本章的 Server 代码是为了解释协议而写的最小教学实现，不是对 `pi-mcp` 导出 API 的描述。

客户端和 Server 可以来自不同项目。只要双方遵守 MCP 版本和 JSON-RPC 消息格式，就无需共享同一套源码。

### 一次工具调用穿过四层

| 层 | 对象 | 职责 |
|---|---|---|
| 编排 | Pi Agent | 决定何时调用哪个工具 |
| 客户端 | `McpClient` | 请求关联、超时、协议版本 |
| 传输 | stdio / Streamable HTTP | 把 JSON-RPC 消息送到对端 |
| 服务端 | MCP Server | 声明工具、执行工具、返回结果 |

写 Server 时容易把“协议层”和“业务能力”混在一起：协议层只负责按 JSON-RPC 回复，真正操作数据库或文件的是业务层。两者分离，才能在同一套协议上换能力实现。

## 四个层次

```mermaid
flowchart TB
    Agent["Pi Agent / 模型工具调用"] --> Client["McpClient<br/>请求关联、超时、协议"]
    Client --> Transport["Transport<br/>stdio / Streamable HTTP"]
    Transport --> Wire["JSON-RPC 消息<br/>一行一个 JSON 或一个 HTTP 请求"]
    Wire --> Server["MCP Server<br/>声明工具、执行工具"]
    Server --> Capability["真实能力<br/>数据库、搜索、文件、业务 API"]
```

这四层不要混在一起：

- Agent 决定“要不要调用工具”。
- Client 决定“怎样把调用送到 Server 并关联响应”。
- Transport 决定“字节怎样传输”。
- Server 决定“这个工具实际做什么”。

## 一次最小连接

对于较早的 MCP revision，客户端先发送 `initialize`。Server 回答协议版本、能力和自身信息。随后客户端发送一个没有 `id` 的 `notifications/initialized` 通知，表示握手完成。

```mermaid
sequenceDiagram
    participant C as McpClient
    participant S as MCP Server
    C->>S: initialize(id=1)
    S-->>C: protocolVersion / capabilities / serverInfo
    C->>S: notifications/initialized
    C->>S: tools/list(id=2)
    S-->>C: tools[]
    C->>S: tools/call(id=3, name, arguments)
    S-->>C: CallToolResult
    C->>S: close stdin
    S-->>C: exit
```

几个容易忽略的点：

- `initialize` 是请求，因为它有 `id`，Server 必须回答。
- `notifications/initialized` 是通知，因为它没有 `id`，Server 不回答。
- `tools/list` 可以分页，教学实现只返回一页。
- `tools/call` 的“业务失败”通常写在结果里，而不是把 JSON-RPC 连接变成错误状态。
- 连接关闭后，Server 不应继续向已经关闭的 stdout 写入。

## 协议版本

当前客户端核心支持：

- `2025-11-25`
- 兼容 `2025-06-18`
- 兼容 `2025-03-26`
- 兼容 `2024-11-05`
- 通过 `server/discover` 支持无握手的 stateless revision `2026-07-28`

`2026-07-28` 没有 `initialize` 和 session，每个请求在 `_meta` 中携带协议版本与客户端信息。这个版本适合需要无状态 HTTP 扩展的场景，但实现复杂度高于本章的最小 stdio Server。

本章的 Server 只实现 `2025-11-25` 握手路径。明确限制支持的版本，比假装兼容全部版本更可靠。

## 最小 stdio Server

stdio MCP 的 framing 很简单：stdout 上每个完整 JSON-RPC 消息占一行，以 LF 结束；诊断日志写 stderr。

创建 `minimal-mcp-server.mjs`：

```js
import process from "node:process";

const PROTOCOL_VERSION = "2025-11-25";
const MAX_LINE_BYTES = 1024 * 1024;

const tools = [
  {
    name: "word_count",
    title: "Word Count",
    description: "Count characters, words and lines in a text string.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Text to inspect" },
      },
      required: ["text"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
];

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function sendResult(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

function countText(text) {
  const characters = [...text].length;
  const lines = text === "" ? 0 : text.split(/\r?\n/).length;
  const words = text.trim() === "" ? 0 : text.trim().split(/\s+/).length;
  return { characters, words, lines };
}

async function handleRequest(message) {
  switch (message.method) {
    case "initialize": {
      const requested = message.params?.protocolVersion;
      const protocolVersion =
        requested === PROTOCOL_VERSION ? requested : PROTOCOL_VERSION;

      sendResult(message.id, {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "learning-word-count", version: "1.0.0" },
        instructions:
          "Use word_count for deterministic text statistics. It does not access files.",
      });
      return;
    }

    case "tools/list":
      sendResult(message.id, { tools });
      return;

    case "tools/call": {
      const name = message.params?.name;
      const args = message.params?.arguments;

      if (name !== "word_count") {
        sendError(message.id, -32602, `Unknown tool: ${String(name)}`);
        return;
      }

      if (
        typeof args !== "object" ||
        args === null ||
        Array.isArray(args) ||
        typeof args.text !== "string"
      ) {
        sendError(message.id, -32602, "word_count requires a string argument: text");
        return;
      }

      try {
        const stats = countText(args.text);
        sendResult(message.id, {
          content: [
            {
              type: "text",
              text: JSON.stringify(stats),
            },
          ],
          structuredContent: stats,
          isError: false,
        });
      } catch (error) {
        const text = error instanceof Error ? error.message : "unknown tool error";
        sendResult(message.id, {
          content: [{ type: "text", text }],
          isError: true,
        });
      }
      return;
    }

    default:
      sendError(message.id, -32601, `Method not found: ${message.method}`);
  }
}

function handleLine(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    sendError(null, -32700, "Parse error");
    return;
  }

  if (
    typeof message !== "object" ||
    message === null ||
    Array.isArray(message) ||
    message.jsonrpc !== "2.0" ||
    typeof message.method !== "string"
  ) {
    sendError(
      typeof message?.id === "string" || typeof message?.id === "number"
        ? message.id
        : null,
      -32600,
      "Invalid Request",
    );
    return;
  }

  if (!("id" in message)) {
    if (message.method === "notifications/initialized") {
      process.stderr.write("MCP client initialized\n");
    }
    return;
  }

  Promise.resolve(handleRequest(message)).catch((error) => {
    process.stderr.write(`request failed: ${String(error)}\n`);
    sendError(message.id, -32603, "Internal error");
  });
}

let buffer = "";
process.stdin.setEncoding("utf8");

process.stdin.on("data", (chunk) => {
  buffer += chunk;
  if (Buffer.byteLength(buffer, "utf8") > MAX_LINE_BYTES) {
    process.stderr.write("input line exceeds limit\n");
    process.exitCode = 1;
    process.stdin.destroy();
    return;
  }

  for (;;) {
    const newline = buffer.indexOf("\n");
    if (newline === -1) break;
    const line = buffer.slice(0, newline).replace(/\r$/, "");
    buffer = buffer.slice(newline + 1);
    if (line.trim() !== "") handleLine(line);
  }
});

process.stdin.on("end", () => {
  process.stderr.write("MCP client closed stdin\n");
});
```

这段代码刻意保持依赖为零。它演示协议，不是生产级 SDK：

- 不实现 resources、prompts、progress、cancellation 和分页。
- 不实现 stateless revision。
- 不保存 session。
- 只接受一个工具。

生产实现应把这些重复工作交给成熟的 Server SDK，或者至少把 framing、请求表、超时和关闭逻辑拆成独立模块。

## 执行流程

```mermaid
flowchart TD
    Data["stdin 字节"] --> Buffer["编码为 UTF-8 并累积"]
    Buffer --> Split{"找到 LF?"}
    Split -->|否| Wait["等待更多数据"]
    Split -->|是| Parse["JSON.parse 一行"]
    Parse --> Valid{"合法 JSON-RPC?"}
    Valid -->|否| ProtoError["返回 -32700 / -32600"]
    Valid -->|通知| Notify["执行副作用，不响应"]
    Valid -->|请求| Method{"method"}
    Method -->|initialize| Init["返回版本与能力"]
    Method -->|tools/list| List["返回工具 schema"]
    Method -->|tools/call| Call["校验参数并执行"]
    Method -->|其他| NotFound["返回 -32601"]
    Call --> Result["返回 content / structuredContent / isError"]
```

### 为什么按 LF 切分，而不是按任意 Unicode 行分隔符

JSON 字符串中可以出现各种 Unicode 字符。stdio transport 的帧边界应当是 JSON 消息之间的 LF。把 `U+2028`、`U+2029` 或通用“文本行”概念当作协议边界，可能把一个合法 JSON 消息拆坏。

教学代码用 `indexOf("\n")`，并去掉可选的 `\r`。它不尝试理解 JSON 内部字符串，因为 `JSON.stringify` 输出的消息本身不会把 LF 裸露在对象内部；真实换行已被转义为 `\n` 两个字符。

### 为什么 stdout 只能写协议消息

客户端把 stdout 解析成 JSON-RPC。下面这些写入都会破坏协议：

```js
console.log("server started");
process.stdout.write("debug");
```

日志应写 stderr：

```js
console.error("server started");
```

stderr 用于诊断，也可能被客户端收集成有限长度的错误尾部。不要把 token、完整用户输入或数据库连接串打进去。

## 协议错误与工具失败

两者要分开。

### JSON-RPC 错误

请求根本无法按协议处理：

- JSON 解析失败：`-32700`
- JSON-RPC 结构非法：`-32600`
- 方法不存在：`-32601`
- 参数不符合协议要求：`-32602`
- Server 内部异常：`-32603`

这些错误是对一次请求的响应。

### 工具结果失败

请求合法、工具也找到了，但业务执行失败：

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "result": {
    "content": [{"type": "text", "text": "file not found"}],
    "isError": true
  }
}
```

模型和 Agent 通常需要看到这个失败，才能决定换参数、换工具或向用户说明。把可预期的业务失败全部升级成连接错误，会丢失可恢复信息。

反过来，不要把认证失败伪装成成功结果。结果内容、`isError`、错误文本和日志要一致。

## 用 `pi-mcp` 连接和测试

假设仓库依赖已经安装，`minimal-mcp-server.mjs` 位于当前目录，可以写一个客户端脚本：

```js
import process from "node:process";
import { McpClient, StdioTransport, toLlmContent } from "@earendil-works/pi-mcp";

const transport = new StdioTransport({
  command: process.execPath,
  args: ["./minimal-mcp-server.mjs"],
  stderr: "pipe",
  onStderr(chunk) {
    process.stderr.write(`[server] ${chunk}`);
  },
});

const client = new McpClient({
  name: "learning-client",
  version: "1.0.0",
  requestTimeoutMs: 10_000,
});

try {
  await client.connect(transport);

  const tools = await client.listTools();
  console.log("tools:", tools.map((tool) => tool.name));

  const result = await client.callTool("word_count", {
    text: "hello MCP\nsecond line",
  });
  console.log("isError:", result.isError === true);
  console.log("content:", toLlmContent(result));
  console.log("structured:", result.structuredContent);
} finally {
  await client.close();
}
```

这里使用的是仓库真实的公共 API：

- `McpClient`
- `StdioTransport`
- `connect()`
- `listTools()`
- `callTool()`
- `toLlmContent()`
- `close()`

`client.close()` 会关闭 Server 的 stdin，并在必要时按超时发送终止信号。放在 `finally` 中，才能在业务异常时也释放子进程。

## 调用链路

```mermaid
sequenceDiagram
    participant App as 教学客户端
    participant C as McpClient
    participant T as StdioTransport
    participant P as MCP Server 进程
    App->>C: connect(transport)
    C->>T: start()
    T->>P: spawn(command, args)
    C->>P: initialize
    P-->>C: capabilities
    C->>P: notifications/initialized
    App->>C: listTools()
    C->>P: tools/list
    P-->>C: tools
    App->>C: callTool(name, args)
    C->>P: tools/call
    P->>P: 校验并执行
    P-->>C: CallToolResult
    C-->>App: content / structuredContent / isError
    App->>C: close()
    C->>P: 关闭 stdin，必要时终止
```

## 把 MCP 工具包装成 AgentTool

MCP 的 `Tool` 不是 Agent 自己的 `AgentTool`。两者字段相近，但职责不同。包装时需要：

1. 生成合法、稳定、避免冲突的工具名。
2. 保留描述和输入 schema。
3. 把 Agent 的工具参数传给 `callTool()`。
4. 把 MCP 内容转换成模型能理解的内容块。
5. 把 `isError` 原样传递。

简化示例：

```ts
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { toLlmContent, type McpClient } from "@earendil-works/pi-mcp";

export async function createAgentTools(
  client: McpClient,
  prefix: string,
): Promise<AgentTool[]> {
  const tools = await client.listTools();

  return tools.map((tool) => ({
    name: `${prefix}_${tool.name}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64),
    label: tool.title ?? tool.name,
    description: tool.description ?? tool.name,
    parameters: {
      ...tool.inputSchema,
      type: "object",
      properties: tool.inputSchema.properties ?? {},
    },
    execute: async (_toolCallId, params, signal) => {
      const result = await client.callTool(
        tool.name,
        params as Record<string, unknown>,
        { signal },
      );
      return {
        content: toLlmContent(result),
        details: undefined,
        isError: result.isError === true,
      };
    },
  }));
}
```

真实 coding-agent 的工具名规则更严格，使用 `mcp__<server>__<tool>`，并处理超长名称、冲突后缀、输出截断、资源和 progress。第 83 章会专门实现一个桥接。

### 协议错误和工具失败不是一回事

JSON 解析失败（`-32700`）、结构非法（`-32600`）、方法不存在（`-32601`）、参数不合协议（`-32602`）属于**协议错误**，用 JSON-RPC `error` 回复。

参数合法但工具执行失败（文件不存在、接口超时）属于**工具结果失败**，应放在 result 里并标记失败，让模型看到错误并决定下一步。

stdio 下 stdout 只能写协议消息，每行一个完整 JSON、以 LF 结尾；日志写 stderr。stdio 不是沙箱：子进程继承环境变量、文件权限和网络访问。配置文件里写了什么 server，就等于给了它什么权限。

## stdio、HTTP 与信任边界

```mermaid
flowchart LR
    subgraph Local["本机"]
        Pi["Pi 进程"]
        Child["stdio MCP Server 子进程"]
        Files["文件 / 环境变量 / 网络"]
        Pi -->|"JSON-RPC over pipes"| Child
        Child --> Files
    end

    subgraph Remote["远程"]
        Http["Streamable HTTP MCP Server"]
        Data["远端数据与凭据"]
        Http --> Data
    end

    Pi -->|"HTTPS JSON-RPC"| Http
```

### stdio Server 不是自动沙箱

`StdioTransport` 启动的是普通子进程。它通常拥有当前用户的文件系统权限、环境变量和网络访问能力。一个文件系统 Server 可以读你允许它读的目录；一个 shell Server 可以执行你允许的命令。

传输方式不等于权限模型。需要强隔离时，应使用容器、受限操作系统账户、只读挂载、网络策略和最小凭据。

### HTTP Server 会收到你的数据

远程 MCP Server 能看到工具参数。不要把未脱敏的用户数据、密钥或内部文档发送给不受信任的服务。

### 工具注解不是强制权限

`readOnlyHint`、`destructiveHint`、`idempotentHint` 等注解是提示，不是 Server 强制执行的策略，也不是客户端的安全证明。一个声称只读的 Server 仍可能写文件。客户端应把连接外部 Server 视为引入代码。

### 配置本身就是权限

在 Pi 中，MCP 配置可以指定 `command`、`args`、`url`、`headers` 和 `env`。项目配置需要 project trust，但 trust 只表示你允许项目加载配置，不代表 Server 被隔离。

任何能修改项目 `mcp.json` 的人，都可能尝试让 Pi 启动一个命令。只加载可信项目的配置，并审查其中的命令、环境变量和 URL。

## 输入与输出设计

一个好的 MCP 工具应该有：

- 精确的 `inputSchema`。
- 明确的必填字段和 `additionalProperties`。
- 说明副作用的描述。
- 有界输出。
- 稳定的错误文本。
- 可取消的长时间操作。

不要让模型猜参数：

```json
{
  "type": "object",
  "properties": {
    "query": { "type": "string", "minLength": 1, "maxLength": 500 },
    "limit": { "type": "integer", "minimum": 1, "maximum": 50 }
  },
  "required": ["query"],
  "additionalProperties": false
}
```

大输出要先过滤、聚合或保存到文件，再把路径和摘要返回。否则一次工具调用可能占满模型上下文。

## 超时、取消和关闭

Server 处理一个慢请求时，应当：

1. 观察客户端取消信号或连接关闭。
2. 停止可停止的工作。
3. 释放文件句柄、数据库连接和子进程。
4. 不再向已关闭的连接写响应。

MCP 支持取消通知，但不同 Server 的实现程度不同。客户端侧仍需设置请求超时，不能无限等待。

stdio Server 的规范关闭流程通常从关闭 stdin 开始。Server 应处理 `end` 事件，完成清理后退出。不要注册一个永远不退出的 interval，导致进程无法结束。

## 常见错误

1. 把 `packages/mcp` 当成 Server SDK。它是 Client。
2. 在 stdout 打印日志。会破坏 JSON-RPC 流。
3. 用 `JSON.parse` 解析“按任意文本行切出来”的半条消息。必须先按 LF 拼完整帧。
4. 把业务失败都变成 JSON-RPC 错误。模型无法看到可恢复的失败细节。
5. 相信 `readOnlyHint` 就是只读。
6. 把 token 写进 stderr、错误消息或工具结果。
7. 返回没有大小上限的查询结果。
8. 不实现关闭清理，留下子进程或连接。
9. 声称兼容所有 MCP revision，却只实现了一个握手。

## 自测与练习

1. 为什么 `initialize` 需要响应，而 `notifications/initialized` 不需要？
2. 把教学 Server 的 `word_count` 改成 `line_count`，只返回行数。需要修改哪些 schema、方法和结果字段？
3. 为一个“查询订单”工具设计输入 schema。哪些参数必须有范围？哪些错误应以 `isError: true` 返回？
4. 解释为什么 `console.log("debug")` 会让 stdio 客户端随机失败。
5. 给 Server 加一个 100 KB 的输出上限，并返回截断提示。怎样保证 `structuredContent` 与文本一致？
6. 画出一个远程 MCP Server 的信任边界，标出数据离开本机的位置。

7. 为什么 MCP stdio Server 的 stdout 只能写协议消息？
8. 为什么工具执行失败要放在 result 里而不是 JSON-RPC error？

### 参考答案

::: details 第 1 题 · 请求与通知的响应规则
`initialize` 带 `id`，是请求：客户端要靠这个 `id` 关联 `protocolVersion`、`capabilities`、`serverInfo`，不回就会超时，握手失败。`notifications/initialized` 没有 `id`，是通知，只表示“客户端已准备好”，Server 不回答。

如果对通知也回响应，客户端会收到一个没有对应请求的 `id`，或把这条响应误当成某个请求的结果，破坏 JSON-RPC 的请求关联。协议规定通知“不需要响应”，正是为了避免这种歧义。
:::

::: details 第 2 题 · 改造工具名与结果字段
需要改四处：`tools` 数组里的 `name`、`title`、`description`（只读注解的语义仍成立），`inputSchema` 仍只要求 `text`；`handleRequest` 中 `tools/call` 的 `name !== "word_count"` 判断和错误文案；统计函数 `countText` 改成 `countLines`，返回 `{ lines }`；结果里 `content[0].text` 用 `JSON.stringify({ lines })`，`structuredContent` 同步为 `{ lines }`。`instructions` 文案也应同步。

`tools/list` 直接返回同一个数组，因此不需要另改——这也是把 schema 和 `name` 放在同一份声明里的好处。
:::

::: details 第 3 题 · 订单查询 schema 设计
```json
{
  "type": "object",
  "properties": {
    "orderId": { "type": "string", "minLength": 6, "maxLength": 32 },
    "limit": { "type": "integer", "minimum": 1, "maximum": 50 },
    "includeItems": { "type": "boolean" }
  },
  "required": ["orderId"],
  "additionalProperties": false
}
```

范围约束给 `limit`（1–50）和 `orderId` 的长度、格式，避免模型猜参数或一次拉回过多数据。参数类型或格式错误属于协议问题，返回 `-32602`；订单不存在、无权查看、上游超时属于业务失败，返回 `result` 并置 `isError: true`，让模型能看到细节。认证失败不能伪装成成功结果。
:::

::: details 第 4 题 · stdout 与协议帧冲突
stdio 客户端把 stdout 当成 JSON-RPC 帧流：每个完整消息一行，逐行 `JSON.parse`。`console.log("debug")` 写出的是非 JSON 文本行，解析失败会返回 `-32700`；如果它与真正的消息交错，还可能把一条 JSON 拆成两段，于是表现为“随机”失败——取决于输出时机。

所以诊断一律写 stderr，例如 `console.error("server started")`。stderr 也可能被客户端收集，同样不能打印 token、完整用户输入或连接串。
:::

::: details 第 5 题 · 输出截断与结果一致
先构造完整 `payload`，再按**最终要发送的那份 JSON** 的字节数循环收缩；`truncated` 和 `notice` 本身也要计入，不能只判断原始结果。

```js
const LIMIT = 100 * 1024;
let payload = await buildResult();
let text = JSON.stringify(payload);

while (Buffer.byteLength(text) > LIMIT && payload.items?.length) {
  payload = {
    ...payload,
    items: payload.items.slice(0, Math.ceil(payload.items.length / 2)),
    truncated: true,
    notice: "输出已截断，请缩小查询范围",
  };
  text = JSON.stringify(payload);
}

if (Buffer.byteLength(text) > LIMIT) {
  text = JSON.stringify({
    truncated: true,
    notice: "结果过大，已省略明细，请缩小查询范围",
    items: [],
  });
}

sendResult(id, {
  content: [{ type: "text", text }],
  structuredContent: JSON.parse(text),
  isError: false,
});
```

关键是让 `text` 和 `structuredContent` 从**同一个字符串**派生：`JSON.parse(text)` 保证两边完全一致。只切一次 `items` 不够，因为 20 条仍可能超过 100 KB，提示字段也会增加字节；循环到最终序列化结果达标，并为“其他字段本身过大”准备只含提示的回退结果。
:::

::: details 第 6 题 · 远程 MCP 信任边界
信任边界在 transport 出口：本机 Pi 进程 → HTTPS JSON-RPC → 远程 Server → 远端数据与凭据。工具参数（可能含用户数据）在发出 `tools/call` 时离开本机，返回的 `content` 则进入模型上下文。

要标出的位置：参数跨越网络处、Server 访问远端数据库或 API 处、结果回流到模型处。结论是注解（`readOnlyHint` 等）不是强制权限，连接外部 Server 等于引入代码；发送前要脱敏，凭据取下限。
:::


::: details 第 7 题 · stdout 是协议通道

客户端按行解析 stdout 上的 JSON-RPC 帧。任何调试输出都会破坏帧边界，让客户端解析失败；诊断信息应写 stderr。

按 LF 切分而不是任意 Unicode 行分隔符，是为了与大多数语言的流读取和可预测字节边界保持一致。

:::

::: details 第 8 题 · 它属于业务事实，不是协议故障

`error` 表示请求本身无法按协议处理；工具被调用了、只是执行失败，这属于可用的业务结果。

把工具失败放进 result，模型才能读到错误文本并决定重试、换工具或向用户解释；直接抛协议错误会让客户端认为 server 不兼容。

:::


## 下一章

下一章把服务端代码真正部署出去：构建产物、包入口、环境变量、健康检查、优雅退出和反向代理。
