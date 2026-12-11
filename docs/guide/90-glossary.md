---
title: "第 90 章 术语表"
description: "第 90 章 术语表 —— Pi Agent 学习手册章节"
---

# 第 90 章 术语表

## 使用说明

每个术语给出一句话定义，并指出它在 Pi 中的位置。第一次遇到不熟悉的词时先查这里，再回到对应章节。

## A

### Agent

一个能接收消息、调用模型、执行工具并循环直到完成的运行时对象。Pi 中低层实现在 `packages/agent/src/agent.ts`，产品层编排在 `packages/coding-agent/src/core/agent-session.ts`。

### Agent Loop

“模型请求 -> 工具执行 -> 工具结果回填 -> 再次请求模型”的循环。核心实现在 `packages/agent/src/agent-loop.ts`。

### AgentMessage

Agent 内部使用的消息类型，可能包含 UI-only 或扩展消息。它不是直接发给 LLM 的 `Message`，需要经过 `convertToLlm()`。

### `agent_end`

一次低层 Agent run 结束的事件。它不代表不会再有重试、compaction 或队列工作。

### `agent_settled`

Pi 确认当前不会有自动后续工作时发出的事件。客户端等待最终完成时应等它，而不是等 `agent_end`。

### AbortSignal

Node.js 和 Web API 中的取消信号。文件、网络、子进程和工具执行都应传递它，用户取消时才能及时停止。

## B

### Branch

Session 树中从根到某个 leaf 的一条路径。模型只看到当前 active branch，而不是整个 Session 文件。

### Buffer

Node.js 中表示二进制数据的类。读取文件、网络数据和编码转换时经常出现。

## C

### Chord

Pi 的多进程对象运行时，支持 contract、facet、reference、插件和热重载。属于高级模块，不是理解主链路的起点。

### Codemode

让模型生成 JavaScript，在 QuickJS 沙箱中调用工具的代码模式。工具通过 `await tools.name(args)` 访问，脚本没有 Node、文件系统、网络和定时器。

### Compaction

上下文压缩。把旧消息总结成摘要，减少下一次模型请求的 token 数。原始 Session entry 不会被删除。

### Context Window

模型一次请求能接收的最大 token 数。接近上限时需要裁剪、compaction 或换更大上下文的模型。

### `custom` entry

Session 中不进入模型上下文的扩展数据 entry。用 `pi.appendEntry(customType, data)` 写入。

### `custom_message`

会进入模型上下文的扩展消息 entry，通常被转换成 user message。

## D

### Durable

Pi 的持久化 Agent runtime，标注为 Experimental。它关注崩溃恢复、任务状态和原子提交。

### Delta

流式响应中的增量片段，例如 `text_delta`、`thinking_delta`、`toolcall_delta`。

## E

### Entry

Session JSONL 中的一条记录，例如 message、compaction、model_change、custom。每条 entry 有 `id`、`parentId` 和 `timestamp`。

### Extension

运行在 Pi 进程内的 TypeScript 模块，可以注册工具、命令、Provider、事件处理器和 UI。它不是独立进程，也不是沙箱。

## F

### Facet

Chord 中对象暴露给不同运行环境的一面，例如 server facet、worker facet、web facet。

### Follow-up

当前 run 结束后再处理的消息。与 steering 不同，它不会插入正在进行的 turn。

## G

### Gateway

通常指模型 API 网关或代理。排查认证和网络问题时，要区分直连 Provider 与经过网关。

## H

### Header

Session 文件的第一条记录，包含版本、Session ID、时间戳、cwd 和可选父 Session。

## J

### JSONL

每行一个完整 JSON 对象的文本格式。Pi 的 Session、RPC 和事件流都使用它。

### JSON-RPC

MCP 使用的请求/响应协议。Pi 的 `pi-mcp` 实现了自己的客户端，不依赖官方 SDK。

## L

### Leaf

Session 树中当前分支的末端。`leafId` 决定模型看到哪条路径。

### LLM

Large Language Model，大语言模型。它接收消息和工具声明，输出文本、thinking 或 tool call。

## M

### MCP

Model Context Protocol，用于连接外部工具服务器。Pi 支持 stdio、Streamable HTTP、pipe 和内存 transport。

### Message

LLM API 中的消息，角色通常是 `system`、`user`、`assistant`、`toolResult`。

### Model

某个 Provider 提供的具体模型。Pi 的模型目录包含上下文窗口、价格、输入类型和能力。

## P

### Principal

Chord 中的调用主体，用于权限和身份判断。

### Projection

从 Session entry 生成“模型实际看到的消息”的过程。Compaction、custom entry 和 context edit 都在投影阶段生效。

### Provider

模型 API 的提供方，例如 Anthropic、OpenAI 或自定义代理。Provider 负责认证、请求格式和流式响应解析。

## R

### RPC

Pi 的子进程 JSONL 协议。stdin 发送命令，stdout 返回 response 和 event，stderr 用于诊断。

### Run

一次从 prompt 开始到 `agent_settled` 的完整执行过程。一个 run 可能包含多个 turn。

## S

### SDK

同进程 TypeScript API。Pi 的 `createAgentSession()` 返回可直接调用的 `AgentSession`。

### Session

一段可恢复的对话历史，以追加式树结构保存在 JSONL 文件中。

### Skill

包含 `SKILL.md` 的目录。启动时只把名称、描述和路径放进 system prompt，需要时再加载完整说明。

### SSE

Server-Sent Events，服务器到客户端的单向流。适合把 Agent 事件推给浏览器。

### Steering

在 Agent 正在运行时插入的消息，用于改变当前方向。与 follow-up 的“结束后再处理”不同。

### `stopReason`

Assistant 消息结束的原因，例如 `stop`、`length`、`toolUse`、`error`、`aborted`、`deferred`。

### System Prompt

每次请求都放在最前面的系统指令，包含角色、工具说明、项目上下文和安全规则。

## T

### Token

模型处理文本的基本单位。上下文窗口、价格和 compaction 都以 token 计量。

### Tool Call

模型输出的一种内容块，包含工具名、参数和 `toolCallId`。它不是函数调用本身，真正执行发生在宿主。

### Tool Result

工具执行后的结果消息，必须用 `toolCallId` 关联回对应的 tool call。

### Turn

Agent Loop 中的一轮：一次模型请求，加上它产生的工具执行和工具结果。

### TUI

Terminal User Interface，Pi 的终端界面。`packages/tui` 提供组件、差分渲染和终端控制。

## W

### WAL

SQLite 的 Write-Ahead Logging 模式。它改善并发读写，但不代表可以无限并发写。

### WebSocket

全双工长连接。适合双向实时通信；SSE 只适合服务器到客户端。

### 查词要按“现象 → 事件 → 定义”走

术语表不是小说，不必从头读到尾。遇到看不懂的词时按三步走：先在正文里找到它出现的**现象**（例如“`agent_end` 之后 UI 又显示了一轮工具调用”），再查它对应的**事件或数据结构**，最后回到术语定义确认它与相邻概念的区别。

只查定义不看现象，容易记住一句话却认不出实际场景；只看现象不查定义，则会把不同层的东西混成一团。

### 三组缩写不要按字面猜

| 缩写 | 全称 / 含义 | 常见误解 |
|---|---|---|
| SDK | Software Development Kit，同进程 API | 以为它和 RPC 一样要解析 JSONL |
| RPC | Remote Procedure Call，子进程协议 | 以为 stdout 可以随便打日志 |
| MCP | Model Context Protocol，外部工具协议 | 以为 Server 在 Pi 进程内运行 |

`Codemode` 是另一回事：它是把多个步骤放进沙箱脚本、由模型一次性调用的运行时能力，不等于“把代码模式打开”。

## 容易混淆的对比

| 概念 A | 概念 B | 区别 |
|---|---|---|
| `agent_end` | `agent_settled` | 前者是一次 run 结束，后者是确认无自动后续工作 |
| turn | run | 一个 run 可包含多个 turn |
| branch | fork | branch 移动 leaf；fork 创建新 Session 文件 |
| `custom` | `custom_message` | 前者不进入上下文，后者会 |
| steering | follow-up | 前者插入当前运行，后者结束后处理 |
| Extension | MCP Server | 前者同进程运行，后者通常是外部进程或服务 |
| SSE | WebSocket | 前者单向，后者双向 |
| compaction | 删除历史 | compaction 保留原始 entry，只改变投影 |

## 下一章

下一章是命令速查，按开发、运行、测试、MCP 和 RPC 分组。
