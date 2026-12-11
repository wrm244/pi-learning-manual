---
title: "第 80 章 从零实现迷你 Agent"
description: "前面已经分别讲过消息、工具调用、流式事件和 Agent Loop。本章把这些概念压缩进一个不依赖真实模型的小程序用确定性数据模拟一次 assistant 工具调用；把 tool result 回填到消息历史；再请求一次“模型”，…"
---

# 第 80 章 从零实现迷你 Agent

## 本章目标

前面已经分别讲过消息、工具调用、流式事件和 Agent Loop。本章把这些概念压缩进一个不依赖真实模型的小程序。

读完后你应当能：

- 用确定性数据模拟一次 assistant 工具调用。
- 把 tool result 回填到消息历史。
- 再请求一次“模型”，得到最终回答。
- 处理未知工具、工具异常、最大轮数和提前终止。
- 说清楚 fake model 与真实 LLM 的边界。

本章示例不是 Pi runtime 的替代品，也不伪造真实模型输出。它是一个用于理解控制流的教学程序。

### fake model 像自动售货机，不是厨师

`fakeModel()` 按最后一条消息的角色走固定分支：`user` → 写死的 `count_lines` 调用；`toolResult` → 拼出最终回答。没有采样、没有概率、没有工具选择。

它能验证的是宿主控制流：历史怎么拼、工具怎么执行、结果怎么回填、`maxSteps` 如何生效。它不能证明真实模型会选择这个工具、能理解自然语言或会自我纠错。把 fake model 换成 Provider 时，替换的是“决策来源”，循环结构不变。

## 为什么先用 fake model

真实 Provider 调用有三个干扰：

1. 网络和认证失败会让程序行为不稳定。
2. 模型每次都输出不同文本，不利于观察固定控制流。
3. 会产生费用，还可能把本地数据发给外部服务。

学习 Agent Loop 时，先固定“模型输出”，只观察宿主如何响应。等控制流清楚后，再接入真实 `stream()`。

```mermaid
flowchart LR
    User["用户输入"] --> Agent["我们的循环"]
    Agent --> Fake["fake model<br/>固定脚本"]
    Fake --> Decision{"有 toolCall?"}
    Decision -->|有| Tool["执行本地工具"]
    Tool --> Agent
    Decision -->|没有| Final["最终文本"]
```

## 最小数据模型

先只保留三种消息：

```js
// user
{ role: "user", content: "请统计 README.md 的行数" }

// assistant 请求工具
{
  role: "assistant",
  content: [
    {
      type: "toolCall",
      id: "call-1",
      name: "count_lines",
      arguments: { path: "README.md" }
    }
  ]
}

// 工具结果
{
  role: "toolResult",
  toolCallId: "call-1",
  toolName: "count_lines",
  content: [{ type: "text", text: "README.md has 120 lines" }],
  isError: false
}
```

`role` 决定谁产生这条消息。`toolCallId` 把结果关联回请求。真实 Pi 的消息还有时间戳、usage、stopReason 等字段，但最小循环不需要它们。

## 完整程序

在临时目录创建 `mini-agent.mjs`：

```js
import { readFile } from "node:fs/promises";

const tools = {
  count_lines: {
    description: "Count the lines in a UTF-8 text file.",
    async execute({ path }) {
      if (typeof path !== "string" || path.length === 0) {
        throw new Error("path must be a non-empty string");
      }
      const text = await readFile(path, "utf8");
      const lines = text.length === 0 ? 0 : text.split("\n").length;
      return {
        content: [{ type: "text", text: `${path} has ${lines} lines` }],
        details: { path, lines },
      };
    },
  },
};

// 教学用假模型：第一次请求工具，看到 toolResult 后给出最终文本。
async function fakeModel(messages) {
  const last = messages.at(-1);

  if (last?.role === "user") {
    return {
      role: "assistant",
      content: [
        {
          type: "toolCall",
          id: "call-1",
          name: "count_lines",
          arguments: { path: "README.md" },
        },
      ],
      stopReason: "toolUse",
    };
  }

  if (last?.role === "toolResult") {
    const text = last.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n");
    return {
      role: "assistant",
      content: [
        {
          type: "text",
          text: last.isError ? `工具失败：${text}` : `统计完成：${text}`,
        },
      ],
      stopReason: "stop",
    };
  }

  throw new Error(`fakeModel cannot handle last role: ${last?.role}`);
}

async function executeTool(call) {
  const tool = tools[call.name];
  if (!tool) {
    throw new Error(`Unknown tool: ${call.name}`);
  }
  return tool.execute(call.arguments);
}

async function runAgent(userText, { maxSteps = 6 } = {}) {
  const messages = [{ role: "user", content: userText }];
  const events = [];

  for (let step = 1; step <= maxSteps; step += 1) {
    events.push({ type: "model_request_start", step });
    const assistant = await fakeModel(messages);
    messages.push(assistant);
    events.push({
      type: "assistant_message",
      step,
      content: assistant.content,
      stopReason: assistant.stopReason,
    });

    const calls = assistant.content.filter((block) => block.type === "toolCall");
    if (calls.length === 0) {
      events.push({ type: "agent_end", step });
      return { messages, events };
    }

    for (const call of calls) {
      events.push({ type: "tool_start", step, callId: call.id, name: call.name });

      let result;
      try {
        result = await executeTool(call);
      } catch (error) {
        result = {
          content: [
            {
              type: "text",
              text: error instanceof Error ? error.message : String(error),
            },
          ],
          details: undefined,
          isError: true,
        };
      }

      const toolResult = {
        role: "toolResult",
        toolCallId: call.id,
        toolName: call.name,
        content: result.content,
        details: result.details,
        isError: result.isError === true,
      };
      messages.push(toolResult);
      events.push({ type: "tool_end", step, callId: call.id, isError: toolResult.isError });
    }
  }

  throw new Error(`Agent exceeded maxSteps=${maxSteps}`);
}

const { messages, events } = await runAgent("请统计 README.md 的行数");

for (const event of events) {
  console.log(JSON.stringify(event));
}

console.log("\nFinal message:");
console.log(JSON.stringify(messages.at(-1), null, 2));
```

从仓库根目录运行：

```bash
node /tmp/mini-agent.mjs
```

你需要当前目录中存在 `README.md`。输出是固定的 JSON 事件和最终消息，不是真实模型回答。

## 逐步 trace

第一次循环：

```mermaid
sequenceDiagram
    participant U as 用户
    participant L as 循环
    participant M as fakeModel
    participant T as count_lines
    U->>L: "请统计 README.md 的行数"
    L->>M: messages
    M-->>L: assistant(toolCall call-1)
    L->>L: messages.push(assistant)
    L->>T: execute(arguments)
    T-->>L: content + details
    L->>L: messages.push(toolResult)
```

第二次循环：

```mermaid
sequenceDiagram
    participant L as 循环
    participant M as fakeModel
    L->>M: messages 中包含 toolResult
    M-->>L: assistant(text)
    L->>L: 没有 toolCall
    L-->>L: agent_end
```

注意两个关键动作：

1. assistant 消息先进入历史，工具结果才能引用它的 `toolCallId`。
2. tool result 也进入历史，下一次“请求”才能看到工具做了什么。

漏掉任何一步，真实模型都会看到不完整对话。只保留 tool result 而没有对应 assistant tool call，很多 Provider 会直接拒绝请求。

### 停止条件要分清四种

| 条件 | 触发者 | 含义 |
|---|---|---|
| 没有 tool call | 模型 | 本轮给出最终答案 |
| `maxSteps` 用尽 | 宿主 | 防御性上限，通常是异常而非成功 |
| 工具返回终止标记 | 工具 | 只能说明该工具做完，不代表全局完成 |
| abort / 异常 | 用户或宿主 | 取消或失败，需要清理 |

只有模型不再请求工具，才意味着这一轮对话真正结束。某一步声明“终止”只是局部信号；若还有其它工具调用待回填，提前退出会丢结果。

## 循环停止条件

```mermaid
flowchart TD
    Start["开始 run"] --> Step{"step <= maxSteps?"}
    Step -->|否| Limit["抛错：超过最大轮数"]
    Step -->|是| Model["请求模型"]
    Model --> Calls{"assistant 有 toolCall?"}
    Calls -->|否| End["结束并返回最终消息"]
    Calls -->|是| Execute["逐个执行工具"]
    Execute --> Append["追加 toolResult"]
    Append --> Step
```

至少要有三种边界：

- 模型不再请求工具：正常结束。
- 达到 `maxSteps`：防止模型或 fake script 无限循环。
- 工具失败：把错误作为 tool result 回填，让模型有机会修正；是否终止由上层策略决定。

真实 Agent 还要处理：

- 用户取消。
- Provider 超时或限流。
- context 超限。
- 模型返回不存在的工具。
- 参数 JSON 不合法。
- 同一 assistant 消息中的多个并发工具。
- 工具输出太大。

## 未知工具和工具异常

遇到未知工具时，不要让整个进程崩掉。更合适的做法是生成：

```json
{
  "role": "toolResult",
  "toolCallId": "call-1",
  "toolName": "does_not_exist",
  "content": [
    {
      "type": "text",
      "text": "Unknown tool: does_not_exist"
    }
  ],
  "isError": true
}
```

然后让下一次模型请求看到这个错误。模型可以改参数或换工具。是否允许无限重试由宿主决定。

Pi 的正式实现会把工具抛出的异常转换成 `isError: true` 的 tool result。协议级错误与工具业务错误是两回事：

```mermaid
flowchart LR
    BadJSON["参数 JSON 无效"] --> Protocol["请求/校验错误<br/>工具不执行"]
    ToolThrow["工具内部抛错"] --> ToolError["toolResult<br/>isError=true"]
    ToolReturn["工具返回失败结果"] --> ToolError
    Protocol --> Model["模型看到错误并修正"]
    ToolError --> Model
```

## 多工具调用

assistant 可以一次返回多个 tool call。最小实现可以顺序执行，但必须为每个调用生成结果，并且顺序不必等于完成顺序。

假设两个工具并行完成：

```mermaid
sequenceDiagram
    participant L as 循环
    participant A as tool A
    participant B as tool B
    L->>A: call A
    L->>B: call B
    B-->>L: result B
    A-->>L: result A
    Note over L: 结果按 callId 关联<br/>历史可以按源顺序写入
```

不能因为 B 先完成就丢掉 A，也不能把两个结果都挂到第一个调用上。真实 Pi 默认并行执行，但 preflight 串行，并且只要批次中一个工具要求 sequential，整批顺序执行。

## 提前终止

某些工具是“最终输出工具”，例如返回结构化结果后不希望模型再说一遍。Pi 使用 `terminate` 提示：只有同一批次的所有最终结果都为 `terminate: true`，才跳过自动 follow-up 请求。

教学版可增加：

```js
const shouldTerminate =
  calls.length > 0 &&
  results.length === calls.length &&
  results.every((result) => result.terminate === true);

if (shouldTerminate) {
  return { messages, events };
}
```

不要只看一个结果就提前终止。混合批次中仍有普通工具结果需要模型处理。

## 接入真实模型前要补什么

| 教学版 | 真实 Agent |
|---|---|
| fakeModel 返回完整 assistant | Provider 流式返回 start/delta/end |
| 固定工具表 | 工具发现、schema 校验、权限钩子 |
| 顺序执行 | 并行 preflight、AbortSignal、进度事件 |
| 内存 messages | Session 树、上下文投影、Compaction |
| 抛错停止 | 重试、取消、settled、资源清理 |
| 文本打印 | TUI、JSONL、RPC、SDK 事件 |

下一步读第 43、44、51 章，对照 Pi 的 `agentLoop()`、`runToolCall()` 和 `Agent` 类。

## 实验

1. 把 fake model 的第二轮改成再次请求工具，观察 `maxSteps` 如何阻止循环。
2. 请求一个不存在的工具，确认错误被转换成 tool result。
3. 让工具读取不存在的文件，区分 `ENOENT` 错误和参数校验错误。
4. 增加两个工具调用，记录每个 `toolCallId` 如何对应结果。
5. 给 assistant 增加 `usage` 字段，练习在每轮后累计 token。
6. 把 `runAgent()` 改成 async generator，逐个 `yield` 事件。

## 自测

1. 为什么 assistant tool call 和 tool result 都必须进入消息历史？
2. 为什么 fake model 的输出不能当成真实模型能力证明？
3. 未知工具应该让进程退出，还是回填错误结果？两种策略各适合什么场景？
4. `toolCallId` 解决什么问题？
5. 只有部分工具声明终止时，为什么不能提前结束？
6. 最小循环接入真实 Provider 前，至少还要补哪些安全边界？

7. 为什么 trace 要写出每一步 messages 的最终形状？
8. `maxSteps` 用尽时为什么不应报告“成功完成”？

### 参考答案

::: details 第 1 题 · 调用与结果必须配对
assistant 消息里的 `toolCall` 带 `id`，toolResult 用 `toolCallId` 指回它。两者成对出现，历史才是一段可重放的完整对话：下一次请求把整段 messages 发给模型，模型才能确认“我发起的调用确实执行过、返回了什么”。

漏掉 assistant 侧，toolResult 就成了没有来源的孤儿消息，很多 Provider 会直接拒绝请求；漏掉 toolResult，模型只知道自己发起过调用，看不到结果，无法继续推理或修正。正文的 trace 因此强调两个 push 动作：先 `messages.push(assistant)`，再 `messages.push(toolResult)`。
:::

::: details 第 2 题 · fake model 的能力边界
`fakeModel()` 只是按 `messages.at(-1)` 的 role 走分支：最后一条是 `user` 就返回写死的 `count_lines` 调用，是 `toolResult` 就把文本拼成最终回答。它没有采样、没有概率分布、没有工具选择过程，输出完全由代码分支决定。

因此它能证明的是宿主控制流正确——历史如何拼、工具如何执行、结果如何回填、`maxSteps` 如何生效；不能证明模型能力：不能说明真实模型会选择这个工具、能理解自然语言、能自我纠错。换成真实 Provider 时替换的只是“决策来源”，循环结构不变。
:::

::: details 第 3 题 · 未知工具的处理策略
默认应回填错误结果：构造 `isError: true` 的 toolResult，文本写 `Unknown tool: does_not_exist`，让模型看到失败原因后改参数或换工具，进程继续跑。正文给出的那段 JSON 就是这个形状。

直接让进程退出只适合无法继续的场景：宿主自身初始化失败、扩展加载失败，或 CLI 里明确要求严格失败。分界线是“错误能否交给模型修正”：工具名拼错、参数 JSON 不合法属于可修正，回填后模型会改参数或换工具；只有程序已经无法继续安全运行时才值得退出。是否允许反复重试由宿主的上层策略决定。
:::

::: details 第 4 题 · 调用与结果的关联键
`toolCallId` 是请求与结果之间唯一的关联键。一条 assistant 消息可以同时发起多个 tool call，工具并行执行后完成顺序与声明顺序不同，结果只能靠 id 挂回对应调用，不能靠数组位置或工具名。

它同时解决三件事：写入历史时把结果放到正确位置；UI 和日志把 `tool_start` / `tool_end` 配对显示；重放和恢复时识别哪些调用已有结果。若只按下标关联，B 先完成就会被写到 A 的位置，模型看到的是错配的参数与结果。
:::

::: details 第 5 题 · 批次终止条件
Pi 的规则是“同一批次的所有最终结果都为 `terminate: true` 才跳过自动 follow-up 请求”。教学版对应正文里的 `results.length === calls.length && results.every((result) => result.terminate === true)`。

原因是同一条 assistant 消息可能混着最终输出工具和普通查询工具。只要还有一个普通结果没被模型处理，提前结束就等于把它的内容丢掉，模型永远看不到那次执行。所以判断必须是整批 `every`，而不是 `some`，也不能只看第一个结果。
:::

::: details 第 6 题 · 真实 Provider 的安全边界
正文结尾的表格列出五块缺口：流式事件（start/delta/end 替代一次性 assistant）、工具发现与 schema 校验加权限钩子、并行 preflight 与 `AbortSignal`、Session 树与上下文投影和 Compaction、重试/取消/`agent_settled` 与资源清理。

停止条件一节还列出必须补的异常面：用户取消、Provider 超时或限流、context 超限、模型返回不存在的工具、参数 JSON 不合法、同一消息内多工具并发、工具输出过大。可落地的顺序是先加 `maxSteps` 与输出截断（防上下文一次耗尽），再把 signal 传到每个异步操作（防取消后仍在跑），最后才是重试与持久化。
:::


::: details 第 7 题 · 控制流的证据是历史，不是日志

Agent Loop 的本质是把 assistant 工具调用和 tool result 依次写回同一个数组。只打印“执行了工具”看不出 id 是否配对、顺序是否错位。

逐步 trace 把每一步 messages 的 role、toolCallId 和内容列出来，才能验证下一次“模型”请求看到的历史是否完整。

:::

::: details 第 8 题 · 上限是保险丝，不是正常退出

`maxSteps` 用来防止模型反复调用工具导致无限循环。触发它说明模型没有给出最终答案，属于异常终止。

把它当成功会掩盖模型卡在循环里的问题；正确做法是把部分结果、已执行调用和达到上限的事实一起告诉用户。

:::


## 下一章

[第 81 章 给 Pi 写一个自定义工具](81-pi-custom-tool.md) 会把本章的工具概念落到真实 `defineTool()` 和 `pi.registerTool()` API 上。
