# 第 41 章 Tool Calling 工具调用

## 本章目标

理解 Tool Calling 的真实边界：

- 模型不执行函数，只生成“我想调用什么”的结构化内容。
- 宿主负责校验、授权、执行和回填。
- 工具声明、调用 ID、参数 Schema、结果消息如何配合。
- 为什么工具失败必须明确标记为错误。

读完后，你应能自己画出一次“模型请求工具 → 宿主执行 → 模型继续”的闭环。

## 前置知识

- 完成第 5 章和第 40 章。
- 理解 JSON Schema 的字段约束。
- 知道模型输出属于不可信输入。

## 关键术语

| 术语 | 含义 |
|---|---|
| 工具声明 | 宿主告诉模型有哪些工具、参数结构和用途 |
| Tool Call | 模型生成的结构化“请求调用”数据，不是执行结果 |
| `toolCallId` | 把一次调用和对应结果关联起来的唯一标识 |
| 参数 Schema | 对工具参数类型、必填项和范围的约束 |
| preflight | 执行前的查找、校验和拦截阶段 |
| Tool Result | 宿主执行后回填给模型的结果消息 |

## 先看错误直觉

错误理解：

```mermaid
flowchart LR
    Model["模型"] -.->|错误理解| Read["直接运行 readFile()"]
```

实际过程：

```mermaid
sequenceDiagram
    participant H as 宿主
    participant M as 模型
    participant T as 工具函数
    H->>M: 工具清单 + 消息历史
    M-->>H: toolCall（名字 + JSON 参数）
    H->>H: 校验参数与权限
    H->>T: 执行真正的函数
    T-->>H: 返回值或错误
    H->>H: 生成 toolResult 消息
    H->>M: 历史 + toolResult
    M-->>H: 最终文本或更多 toolCall
```

模型只能产生文本结构。文件、数据库、网络和命令行操作都在宿主进程中发生。

## 工具声明

模型需要知道工具名字、用途和参数结构。Pi 使用 `AgentTool`：

```ts
interface AgentTool<Parameters> {
  name: string;
  label: string;
  description: string;
  parameters: Parameters;
  execute(
    toolCallId: string,
    params: Static<Parameters>,
    signal?: AbortSignal,
    onUpdate?: (partial: AgentToolResult) => void
  ): Promise<AgentToolResult>;
}
```

一个读文件工具的声明可以简化成：

```ts
const readTool = {
  name: "read",
  label: "Read File",
  description: "读取 UTF-8 文本文件。路径必须位于当前项目内。",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "相对路径" }
    },
    required: ["path"],
    additionalProperties: false
  },
  async execute(toolCallId, params, signal) {
    const text = await readUtf8File(params.path, signal);
    return {
      content: [{ type: "text", text }],
      details: { path: params.path }
    };
  }
};
```

真正的 Pi 工具会用 `@earendil-works/pi-schema` 构建参数类型，让 TypeScript 在编译期推导 `params`。但发给模型的仍然是 JSON Schema。

### 描述为什么重要

`description` 是模型选择工具的依据之一。描述应该说明：

- 什么时候用。
- 什么时候不要用。
- 参数含义和限制。
- 返回结果大概是什么。

不要写“做事情”这种空描述。也不要在描述里承诺代码没有实现的行为。

## 模型返回的 ToolCall

Pi 的核心结构是：

```ts
interface ToolCall {
  type: "toolCall";
  id: string;
  name: string;
  arguments: JsonObject;
  argumentsError?: string;
}
```

示意响应：

```json
{
  "role": "assistant",
  "content": [
    {
      "type": "toolCall",
      "id": "call_abc",
      "name": "read",
      "arguments": { "path": "package.json" }
    }
  ],
  "stopReason": "toolUse"
}
```

这不是模型实际运行了 `read`。宿主看到的是：

```text
名字：read
参数：{"path":"package.json"}
调用标识：call_abc
```

`arguments` 是 JSON 对象，不是 JavaScript 代码。永远不要对模型给的参数做 `eval`。

如果 Provider 返回的参数文本不是合法 JSON，Pi 可能保存 `argumentsError`，并把 `arguments` 设成安全的空对象。后续参数校验会失败，而不是把坏 JSON 当命令执行。

## 关联 ID

一次 assistant 消息可以包含多个工具调用：

```json
[
  { "type": "toolCall", "id": "call_1", "name": "read", "arguments": { "path": "a.txt" } },
  { "type": "toolCall", "id": "call_2", "name": "read", "arguments": { "path": "b.txt" } }
]
```

结果必须分别对应：

```json
[
  {
    "role": "toolResult",
    "toolCallId": "call_1",
    "toolName": "read",
    "content": [{ "type": "text", "text": "A" }],
    "isError": false
  },
  {
    "role": "toolResult",
    "toolCallId": "call_2",
    "toolName": "read",
    "content": [{ "type": "text", "text": "B" }],
    "isError": false
  }
]
```

不要按数组位置猜对应关系。并发执行时，完成顺序可能与模型给出顺序不同。Pi 会等所有工具结束后，再按 assistant 源顺序生成持久化的结果消息。

## 完整 Trace

用户说：“读取 `package.json` 并告诉我项目名。”

```mermaid
sequenceDiagram
    participant H as 宿主
    participant M as 模型
    participant R as read 工具
    H->>M: system + user + tools
    M-->>H: assistant(toolCall read)
    Note over M: stopReason = toolUse
    H->>H: 查找工具并校验参数与权限
    H->>R: execute(toolCallId, params)
    R-->>H: 文件内容
    H->>H: 生成 toolResult，加入历史
    H->>M: system + user + assistant + toolResult
    M-->>H: assistant 最终文本
    Note over M: stopReason = stop
```

第 6 步是关键。没有把工具结果发回去，模型只能看见自己说过“我要读取”，看不见文件内容。

## 参数校验是信任边界

模型输出属于外部输入。即使模型平时很“听话”，也必须校验：

```ts
function parseReadArgs(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("参数必须是对象");
  }

  const path = value.path;
  if (typeof path !== "string" || path.length === 0) {
    throw new Error("path 必须是非空字符串");
  }

  if (path.includes("\0")) {
    throw new Error("path 包含非法字符");
  }

  return { path };
}
```

这还不是完整安全策略。你还需要限制路径范围、文件大小、读取权限、是否允许二进制文件和超时。Schema 校验只保证形状，不保证业务安全。

## 工具失败怎么表示

有两种方式：

1. 抛异常：Agent 捕获后生成 `isError: true` 的结果。
2. 主动返回 `isError: true`。

```ts
return {
  content: [{ type: "text", text: "文件不存在: package.json" }],
  details: { code: "ENOENT" },
  isError: true
};
```

不要只把“失败”写进普通成功文本，又设置 `isError: false`。模型和 UI 需要明确的错误信号。错误结果仍然要回填，因为模型需要知道失败原因并决定下一步。

以下信息适合回填：

- 可操作的错误原因。
- 简短上下文。
- 是否需要用户介入。

不要回填：

- 完整堆栈中的绝对敏感路径。
- API Key、Cookie、Token。
- 与修复无关的内部内存地址。

## 工具结果能包含什么

`AgentToolResult` 包含：

```ts
interface AgentToolResult {
  content: (TextContent | ImageContent)[];
  details: unknown;
  structuredContent?: JsonValue;
  usage?: Usage;
  isError?: boolean;
  terminate?: boolean;
}
```

- `content` 发给模型，是模型能看到的工具输出。
- `details` 给日志、TUI 或程序使用，不默认发给模型。
- `structuredContent` 给程序化调用者；它必须和 `outputSchema` 一致，但不发给模型。
- `usage` 是工具自身消耗，不用于主 LLM 上下文计费。
- `terminate` 只是控制提示，不会替代标准工具结果。

这意味着你可以把一大段结构化数据放进 `details`，只把必要摘要放进 `content`。不要让模型读取无用的完整日志。

## 多个工具与 stopReason

常见的两种响应：

```text
只有文本，stopReason = "stop"
只有/包含工具调用，stopReason = "toolUse"
```

也可能出现：

```text
文本 + 多个 toolCall，stopReason = "toolUse"
```

不要假设“有 toolCall 就一定没有文本”。记录完整内容块顺序，界面才能正确展示模型先说了一句什么，再调用了什么。

如果 `stopReason === "length"`，说明输出被截断。Pi 不会执行被截断消息里的工具调用，而是给它们生成失败结果。原因很直接：参数 JSON 可能不完整，执行风险太高。

## 工具定义示例：安全计算器

下面不是 Pi 工具，而是一个独立的本地模拟，帮助理解协议：

```js
const tools = {
  add({ a, b }) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      throw new Error("a 和 b 必须是有限数字");
    }
    return String(a + b);
  }
};

function executeToolCall(call) {
  const tool = tools[call.name];
  if (!tool) {
    return { toolCallId: call.id, isError: true, content: "未知工具" };
  }

  try {
    const output = tool(call.arguments);
    return { toolCallId: call.id, isError: false, content: output };
  } catch (error) {
    return {
      toolCallId: call.id,
      isError: true,
      content: error instanceof Error ? error.message : String(error)
    };
  }
}

console.log(executeToolCall({
  id: "call_1",
  name: "add",
  arguments: { a: 2, b: 3 }
}));
```

真实 Agent 还要做 Schema 校验、权限检查、并发控制和事件通知，但闭环与这里相同。

## 常见安全错误

- 把模型生成的 `arguments` 直接拼进 shell。
- 允许任意绝对路径。
- 工具描述说“只读”，实现却会写文件。
- 把密码或环境变量原样回填给模型。
- 没有超时和取消，卡住的工具永远占着 run。
- 未知工具名时静默当作成功。

正确方向：

```mermaid
flowchart LR
    Allow["白名单工具"] --> Validate["校验参数"]
    Validate --> Permission["最小权限"]
    Permission --> Output["有界输出"]
    Output --> Error["明确错误"]
    Error --> Cancel["可取消"]
```

## 源码定位

```text
packages/ai/src/types.ts
  ToolCall
  ToolResultMessage
packages/agent/src/types.ts
  AgentTool
  AgentToolResult
  BeforeToolCallContext
  AfterToolCallContext
packages/agent/src/agent-loop.ts
  工具查找、参数校验、执行与结果事件
packages/coding-agent/src/core/tools/
  Pi 内置工具实现
```

```bash
rg -n "interface ToolCall|interface AgentTool|toolCallId" packages/ai/src packages/agent/src
```

## 自测

1. 模型说“我调用了 read”时，文件真的被读了吗？
2. 为什么工具结果必须带 `toolCallId`？
3. 多个工具并行完成时，持久化结果按什么顺序排列？
4. 工具失败时为什么不能静默返回空内容？
5. `content`、`details`、`structuredContent` 分别给谁看？
6. 为什么 `length` 截断后的工具调用不能执行？

## 练习

1. 为 `read` 工具写一个最小 JSON Schema，至少包含路径、可选行范围和必填项。
2. 手写两条消息：assistant 的 `toolCall` 与对应的 `toolResult`，检查 ID 一致。
3. 构造一个参数缺失的 Tool Call，设计宿主应该返回什么错误。
4. 把工具结果分成用户可见摘要、模型可见内容、内部结构化细节三部分。
5. 解释为什么工具名和参数都必须经过宿主校验，不能直接 `eval` 或拼接 shell。

## 下一章

[第 42 章 流式响应与事件](42-streaming-events.md) 会解释模型回复如何从一个完整消息变成可观察的增量事件，以及为什么不能把每个增量都当成最终结果。
