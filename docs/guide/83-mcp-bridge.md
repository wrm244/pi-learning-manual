---
title: "第 83 章 MCP Bridge 实战"
description: "第 58 章解释了 MCP 的概念和 Pi 的暴露模式。本章聚焦一个更具体的问题：用 `McpClient` 连接 stdio 或 Streamable HTTP Server；…"
---

# 第 83 章 MCP Bridge 实战

## 本章目标

第 58 章解释了 MCP 的概念和 Pi 的暴露模式。本章聚焦一个更具体的问题：

> 已经有一个会返回工具列表的 MCP Server，怎样把这些工具包装成 Agent 可调用的工具？

读完后你应当能：

- 用 `McpClient` 连接 stdio 或 Streamable HTTP Server。
- 调用 `listTools()` 和 `callTool()`。
- 把 MCP 工具转换成 `AgentTool` 或 Pi `ToolDefinition`。
- 处理工具名、schema、结果内容、错误和进度通知。
- 给大输出设置上限，并正确传递 `AbortSignal`。
- 区分“教学桥接示例”和 Pi 内置 MCP 的命名与暴露策略。

### 桥接是接线员，不是复制工具

`McpClient` 连上 stdio 或 Streamable HTTP Server：`listTools()` 发 `tools/list` 拿到清单；`callTool(name, args, options)` 发 `tools/call` 真正执行。桥接层把 MCP 工具包装成 `AgentTool` 或 Pi `ToolDefinition`，让模型像调用普通工具一样调用它。

清单连接后取一次即可，Server 发 `tools/list_changed` 时再刷新；每次模型请求前都 `listTools()` 只会多一次往返，还可能让同一轮里的工具集合变化。

## 桥接在系统中的位置

```mermaid
flowchart LR
    Model["模型"] -->|toolCall| AgentTool["AgentTool<br/>mcp_server_tool"]
    AgentTool --> Adapter["Bridge 适配层"]
    Adapter --> Client["McpClient"]
    Client --> Transport["stdio / Streamable HTTP"]
    Transport --> Server["MCP Server"]
    Server --> Transport
    Transport --> Client
    Client --> Adapter
    Adapter -->|content / structuredContent / isError| AgentTool
    AgentTool -->|toolResult| Model
```

适配层负责四件事：

1. 把 MCP 工具描述转换成模型能理解的工具声明。
2. 把模型参数原样传给 `callTool()`。
3. 把 MCP 结果转换成文本、图片和错误状态。
4. 把取消、超时和进度通知接回 Agent 工具管线。

## 最小连接

以 stdio Server 为例：

```ts
import { McpClient, StdioTransport } from "@earendil-works/pi-mcp";

const client = new McpClient({
  name: "my-bridge",
  version: "1.0.0",
});

try {
  await client.connect(
    new StdioTransport({
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
    }),
  );

  const tools = await client.listTools();
  console.log(tools.map((tool) => tool.name));
} finally {
  await client.close();
}
```

Streamable HTTP 的连接方式：

```ts
import { McpClient, StreamableHttpTransport } from "@earendil-works/pi-mcp";

const client = new McpClient({ name: "my-bridge", version: "1.0.0" });
await client.connect(
  new StreamableHttpTransport({
    url: "https://example.com/mcp",
  }),
);
```

`pi-mcp` 不支持旧式 HTTP+SSE transport。需要远程连接时，优先确认 Server 是否支持 Streamable HTTP。

### 内容转换有损是常态

MCP 的 `text`、图片和嵌入文本/图片资源可转成模型可见内容；音频、resource link、二进制资源只能给占位文本。`content` 为空但有 `structuredContent` 时，要把它序列化成文本。

`isError: true` 是业务失败，`callTool()` reject 是协议失败；桥接要把两者都变成可理解的 toolResult。大输出必须截断或落盘，并把 `signal`、`timeoutMs` 传给调用。

## 发现工具

`listTools()` 返回 MCP `Tool[]`。每个工具通常包含：

```ts
{
  name: "read_file",
  title: "Read file",
  description: "Read a file from the workspace.",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string" },
    },
    required: ["path"],
  },
  outputSchema: { /* 可选 */ },
}
```

发现流程：

```mermaid
sequenceDiagram
    participant B as Bridge
    participant C as McpClient
    participant T as Transport
    participant S as MCP Server
    B->>C: connect(transport)
    C->>T: start()
    T->>S: initialize
    S-->>T: serverInfo / capabilities
    T-->>C: initialize result
    B->>C: listTools()
    C->>S: tools/list
    S-->>C: tools
    C-->>B: Tool[]
```

不要在每次模型请求前都 `listTools()`。工具列表通常在连接后获取一次，Server 发送 `tools/list_changed` 时再刷新。

## 包装成 AgentTool

下面是一个最小适配器，命名规则是 `<prefix>_<tool>`：

```ts
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { type McpClient, toLlmContent } from "@earendil-works/pi-mcp";

function toToolName(prefix: string, name: string): string {
  return `${prefix}_${name}`
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .slice(0, 64);
}

export async function createMcpTools(
  client: McpClient,
  prefix: string,
): Promise<AgentTool[]> {
  const tools = await client.listTools();

  return tools.map(
    (tool): AgentTool => ({
      name: toToolName(prefix, tool.name),
      label: tool.title ?? tool.name,
      description:
        tool.description ?? tool.title ?? `MCP tool ${tool.name}`,
      parameters: {
        ...tool.inputSchema,
        type: "object",
        properties: tool.inputSchema.properties ?? {},
      },
      outputSchema: tool.outputSchema,

      async execute(_toolCallId, params, signal, onUpdate) {
        const result = await client.callTool(
          tool.name,
          params as Record<string, unknown>,
          {
            signal,
            onProgress(progress) {
              const text =
                progress.message ?? `Progress ${progress.progress}`;
              onUpdate?.({
                content: [{ type: "text", text }],
                details: undefined,
              });
            },
          },
        );

        const content = toLlmContent(result);
        if (result.isError && content.length === 0) {
          content.push({
            type: "text",
            text: `MCP tool ${tool.name} failed`,
          });
        }

        return {
          content,
          details: undefined,
          structuredContent: result.structuredContent,
          isError: result.isError === true,
        };
      },
    }),
  );
}
```

这段代码对应仓库里的最小示例：

```text
packages/agent/examples/mcp-codemode/tools.ts
```

它不是 Pi 内置 MCP 扩展的实现。它用于教学和独立 Agent，命名规则也不同。

## 工具名不是原样透传

模型 Provider 对工具名有限制。Pi 内置 MCP 使用：

```text
mcp__<server>__<tool>
```

规则来自 `packages/mcp/src/naming.ts`：

- 只保留 `[A-Za-z0-9_]`，其他字符替换成 `_`。
- 超过 64 个字符时截断，并追加 8 位 hash。
- 清洗后发生重名时，也追加 hash。

流程：

```mermaid
flowchart TD
    Raw["server + tool"] --> Build["mcp__server__tool"]
    Build --> Clean["替换非字母数字下划线"]
    Clean --> Length{"长度 <= 64?"}
    Length -->|是| Taken{"已被其他 MCP 工具占用?"}
    Length -->|否| Hash["截断 + 8 位 hash"]
    Taken -->|否| Done["最终工具名"]
    Taken -->|是| Hash
    Hash --> Done
```

为什么不能直接使用 MCP 原名：很多 MCP Server 允许 `filesystem.read-file`、`github/search` 这类名字，但 Provider 可能只接受更窄的字符集。桥接层必须做规范化。

## Schema 规范化

Provider 通常要求工具参数是对象 schema，有些还拒绝没有 `properties` 的对象。`normalizeMcpInputSchema()` 做最小修正：

```ts
function normalizeMcpInputSchema(schema) {
  return {
    ...schema,
    type: schema.type ?? "object",
    ...(schema.properties === undefined ? { properties: {} } : {}),
  };
}
```

它不是完整校验器，只保证声明形状可被 Provider 接受。MCP Server 仍应在 `callTool()` 时校验真实参数。

还有一个更严格的检查：`isMcpInputSchemaDeclarable()`。某些属性名（例如 `$vectorSearch` 或带 `<` 的名字）无法声明给模型，只能由 Code Mode 之类的程序调用。

## 结果转换

`toLlmContent()` 的规则：

| MCP block | 转换结果 |
|---|---|
| text | 原样文本 |
| image | 图片内容 |
| embedded text resource | 文本 |
| embedded image resource | 图片 |
| audio | 占位文本 |
| resource link | 占位文本 |
| binary resource | 占位文本 |

如果 `content` 为空但存在 `structuredContent`，`toLlmContent()` 会把结构化内容序列化成 JSON 文本。

转换决策：

```mermaid
flowchart TD
    Result["CallToolResult"] --> Has{"content 非空?"}
    Has -->|是| Map["逐 block 转换"]
    Has -->|否| Structured{"有 structuredContent?"}
    Structured -->|是| Json["JSON.stringify"]
    Structured -->|否| Empty["空内容"]
    Map --> Llm["文本 / 图片 / 占位"]
    Json --> Llm
    Empty --> Llm
```

## 错误处理

MCP 有两种失败：

1. 协议错误：连接断开、超时、JSON-RPC error。`callTool()` 会 reject。
2. 工具错误：Server 正常返回，但 `result.isError === true`。

桥接时不要把两者混为一谈：

```ts
try {
  const result = await client.callTool(name, args, { signal });
  return {
    content: toLlmContent(result),
    isError: result.isError === true,
  };
} catch (error) {
  return {
    content: [
      {
        type: "text",
        text: `MCP request failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      },
    ],
    isError: true,
  };
}
```

状态图：

```mermaid
stateDiagram-v2
    [*] --> Calling
    Calling --> ProtocolError: reject
    Calling --> ToolResult: resolve
    ToolResult --> Success: isError = false
    ToolResult --> ToolError: isError = true
    ProtocolError --> ErrorResult: 转成 isError toolResult
    ToolError --> ErrorResult
    Success --> [*]
    ErrorResult --> [*]
```

如果把协议错误直接抛出到 Agent Loop，工具层会把它转换成 `isError: true` 的 tool result。显式捕获的好处是能补充更清楚的错误文本。

## 输出大小限制

Pi 对模型可见的 MCP 文本有上限：

```ts
export const MCP_OUTPUT_MAX_BYTES = 20 * 1024;
```

`limitMcpContent()` 保留开头和结尾，截断中间，并可选把完整文本保存到临时文件。这样模型不会因为一个巨大日志或目录列表耗尽上下文。

```ts
const { content, fullOutputPath } = await limitMcpContent(
  converted,
  saveToTempFile,
);
```

截断格式会告诉模型原始 token 数、总行数和完整文件路径。模型需要细节时，再用 `read` 工具分页读取。

注意：

- 截断只影响模型可见内容。
- Code Mode 可以直接拿到完整 `structuredContent`。
- 不要把完整大输出塞进 `details`，它仍会占用内存和 UI 渲染成本。

## 取消、超时与进度

```ts
await client.callTool(tool.name, args, {
  signal,
  timeoutMs: 30_000,
  onProgress(progress) {
    console.log(progress.progress, progress.message);
  },
});
```

- `signal` 来自工具的 `execute()`，用户取消或 Agent abort 时会触发。
- `timeoutMs` 是单次请求超时，不要用无限等待。
- `onProgress` 适合把长任务进度转成 `onUpdate()`，让 UI 显示部分结果。

取消后要确保：

1. `callTool()` 尽快 reject。
2. 适配器不吞掉 abort。
3. 不把已取消的结果当成成功结果回填。
4. 连接仍可继续使用，除非 transport 已关闭。

## 资源工具

MCP 除了 tools，还可能提供 resources。Pi 内置 MCP 扩展把资源读取包装成 `read_mcp_resource`，并在资源链接中提示模型使用它。

如果你自己写桥接，至少要考虑：

- `listResources()` 和 `readResource(uri)` 是否暴露给模型。
- 资源链接是否应转成可读文本。
- 二进制资源是否保存到临时文件。
- 资源 URI 是否可能访问越界路径。

## 与 Pi 内置 MCP 的区别

| 维度 | 教学桥接 | Pi 内置 MCP |
|---|---|---|
| 工具名 | `<prefix>_<tool>` | `mcp__<server>__<tool>` |
| 暴露方式 | 直接声明或自行控制 | `codemode` / `deferred` / `direct` / `hidden` |
| 输出限制 | 可自行实现 | `limitMcpContent()` + 临时文件 |
| 资源 | 可选 | `read_mcp_resource` |
| 配置 | 代码里连接 | `mcp.json`、`pi mcp` 命令、project trust |
| 权限 | 取决于宿主 | 经过 Pi 工具管线和扩展 gate |

Pi 内置 MCP 的默认暴露模式是 `codemode`：工具不直接声明给模型，而是通过 Code Mode 调用。这样可以减少工具声明数量，并让模型用代码批量调用。

暴露模式优先级：

- 精确工具名优先于通配模式。
- 多个通配模式中，先匹配者优先。
- 项目级 MCP 配置只在 project trust 后读取。

## 安全边界

MCP Server 是外部程序或远程服务。桥接时要假设：

- Server 可能返回不可信文本。
- Server 可能要求危险参数。
- Server 可能读取或写入宿主文件。
- Server 可能长时间不返回。
- Server 可能在结果中注入提示词。

因此：

- 只连接可信 Server。
- 给工具加白名单和只读模式。
- 限制输出大小。
- 传递 `AbortSignal` 和超时。
- 不让 Server 结果直接决定宿主命令。
- 需要强隔离时使用容器或远程环境。

## 练习

### 练习一：桥接 filesystem Server

用 `@modelcontextprotocol/server-filesystem` 连接一个临时目录：

1. 打印所有工具名和描述。
2. 选择 `read_file`，读取一个文本文件。
3. 把结果包装成 `AgentTool`，用 fake model 触发一次调用。

验收标准：工具名不超过 64 字符；参数 schema 有 `type: "object"` 和 `properties`。

### 练习二：只读白名单

给桥接层增加配置：

- 只允许 `read_file`、`list_directory`、`search_files`。
- 其他工具不注册。
- 记录被过滤的工具名。

验收标准：模型看不到被过滤的工具；日志能解释为什么过滤。

### 练习三：大输出

让 Server 返回超过 20 KB 的文本：

1. 用 `limitMcpContent()` 截断。
2. 保存完整文本到临时文件。
3. 确认模型看到截断提示和文件路径。

验收标准：模型上下文不超限；完整内容仍可读取。

## 自测

1. `listTools()` 和 `callTool()` 分别做什么？
2. 为什么工具名需要清洗和截断？
3. `isError: true` 与 `callTool()` reject 有什么区别？
4. `toLlmContent()` 如何处理音频和资源链接？
5. 为什么要把 `AbortSignal` 传给 `callTool()`？
6. 教学桥接的命名为什么不能直接照搬到 Pi 内置 MCP？

7. 为什么工具名要清洗并追加 hash？
8. 为什么桥接层必须限制输出大小？

### 参考答案

::: details 第 1 题 · listTools 与 callTool 分工
`listTools()` 发 `tools/list`，返回 MCP `Tool[]`：`name`、`title`、`description`、`inputSchema`，可能还有 `outputSchema`，属于发现阶段；`callTool(name, args, options)` 发 `tools/call` 真正执行，返回 `CallToolResult`（`content`、`structuredContent`、`isError`），options 可带 `signal`、`timeoutMs`、`onProgress`。

清单在连接后取一次就够，Server 发 `tools/list_changed` 时再刷新。不要每次模型请求前都 `listTools()`：多一次往返，还可能让工具集合在同一轮里变化。
:::

::: details 第 2 题 · 工具名规范化原因
Provider 对工具名有字符集和长度限制，而 MCP Server 常给出 `filesystem.read-file`、`github/search` 这类含 `.`、`/` 的名字，直接声明会被拒绝。桥接层因此必须规范化：只保留 `[A-Za-z0-9_]`，其他字符替换成 `_`；超过 64 个字符时截断并追加 8 位 hash；清洗后重名也追加 hash。

不做这一步有两个后果：请求被 Provider 拒绝；或者两个不同工具被清洗成同一个名字，后者覆盖前者，模型调到的其实不是它以为的工具。
:::

::: details 第 3 题 · 业务错误与协议错误
`isError: true` 是 Server 正常返回的工具业务失败：协议成功、有 `CallToolResult`，只是这次调用失败。`callTool()` reject 是协议层失败：连接断开、超时、JSON-RPC error，根本没有结果对象。

桥接时不能混为一谈。前者直接把 `result.isError` 映射到 toolResult；后者在 `catch` 里包装成 `isError: true`，文本写 `MCP request failed: ...`。即使不显式捕获，工具层也会把 reject 转成 `isError`，显式捕获的价值是给出更清楚的错误文本。
:::

::: details 第 4 题 · 非文本内容的转换
`toLlmContent()` 只把能直接给模型看的块转成真实内容：`text` 原样文本，`image` 转图片内容，embedded text resource 转文本，embedded image resource 转图片。`audio`、resource link、binary resource 都只生成占位文本，因为模型端点不接受这些负载。

另一个分支是空内容：如果 `content` 为空但存在 `structuredContent`，就把结构化内容 `JSON.stringify` 成文本，避免模型收到一个空结果。
:::

::: details 第 5 题 · AbortSignal 的传递
`signal` 来自工具 `execute()`，用户取消或 Agent abort 时触发。把它传给 `callTool()`，进行中的 `tools/call` 才能尽快 reject；否则远端可能继续跑长查询，适配器还可能把已取消的结果当成成功结果回填，浪费上下文并污染历史。

取消后要逐项确认：`callTool()` 尽快 reject；适配器不吞掉 abort；不把取消结果当成功；连接仍可继续使用，除非 transport 已关闭。另外给 `timeoutMs` 设上限，不要无限等待。
:::

::: details 第 6 题 · 两种命名规则的区别
教学桥接用 `<prefix>_<tool>`，Pi 内置用 `mcp__<server>__<tool>`，规则在 `packages/mcp/src/naming.ts`，还包含 64 字符截断加 8 位 hash、清洗后重名加 hash。

差别不只是风格：内置命名把 server 来源写进工具名，暴露模式（`codemode` / `deferred` / `direct` / `hidden`）、精确名与通配白名单、`mcp.json` 配置都按这个形状匹配。照搬教学命名会与内置工具冲突，也会让按前缀过滤和 Code Mode 包装失效。
:::


::: details 第 7 题 · Provider 的名字规则与碰撞

MCP Server 常给出 `filesystem.read-file` 这类带点、斜杠的名字，而 Provider 对工具名有字符集与长度限制；清洗后还可能把两个不同工具变成同一个名字。

做法：只保留 `[A-Za-z0-9_]`、超长截断到 64 字符并追加 hash、碰撞也追加 hash。否则请求被拒，或后一个工具覆盖前一个。

:::

::: details 第 8 题 · 第三方输出直接进上下文

MCP Server 可能返回整份文件或海量日志。直接塞进 toolResult 会推高 token 费用、拖慢响应，甚至超过上下文窗口。

要在桥接层截断文本、写明省略了多少，并把完整结果写入文件或附件；调用方通过路径获取全量，而不是让模型吞下全部。

:::


## 下一章

下一章把 HTTP、SSE、Session JSONL 和 fake model 串起来，做一个不依赖付费 Provider 的最小全栈 Agent 应用。
