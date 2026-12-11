---
title: "Pi 学习手册"
description: "Pi 学习手册 —— Pi Agent 学习手册章节"
---

# Pi 学习手册

这是一套面向 JavaScript 基础较弱、Node.js 经验不多的读者的中文学习手册。它不只解释 Pi 是什么，还会从 JavaScript 运行模型、Node.js 全栈基础讲起，逐步进入大语言模型（LLM）、Agent 循环、Pi 源码、扩展系统、MCP、持久化和 Web 全栈实战。

手册基于当前仓库的源码与文档编写。代码标识符、命令、路径、类型名保持英文，解释使用中文。仓库会继续变化，阅读源码时请以工作区中的实际文件为准；CLI 选项以 `pi --help` 为准。

## 你会学到什么

- JavaScript 的值、对象、函数、闭包、Promise、`async/await` 和 ES Modules。
- Node.js 的进程、文件系统、流、子进程、HTTP、SSE、AbortSignal 和调试方法。
- TypeScript 在真实项目中的最小必要知识，以及 npm workspaces、monorepo、构建和测试。
- LLM 消息、Token、Tool Calling、流式事件和 Agent Loop 的原理。
- Pi 的 `ai`、`agent`、`coding-agent`、`tui`、`mcp`、`codemode` 等包如何协作。
- Session 树、上下文投影、Compaction、重试、取消、扩展、Skill、MCP 和 Code Mode。
- 如何用 Node.js 写 HTTP API、SSE、持久化、Worker 和最小全栈 Agent 应用。
- 如何阅读源码、定位问题、做练习，并避免常见安全错误。

## 适合谁

- 学过一点 JavaScript，但说不清事件循环、Promise 或模块系统。
- 没系统写过 Node.js 服务端程序。
- 想理解 Agent 开发，而不是只会调用某个聊天接口。
- 想读懂 Pi 这样的真实 Agent 项目。
- 想补 Node.js 全栈能力，最终能独立做一个小型 Agent 应用。

不要求你已经会 TypeScript、React、SQL 或分布式系统。遇到这些内容时，手册会先解释概念，再给出可运行的最小例子。

## 怎么读

全书分为三条路线，可以按目标选择。

先不用按目录从头读到尾。用下面这张表判断自己的起点：

| 当前状态 | 建议起点 |
|---|---|
| 还没有独立写过几十行 JavaScript | `00` → `02` → `03` → `04` → `05` → `06` → `10` |
| 会写 JavaScript，但没写过 Node 服务 | `05` → `06` → `20` → `27` → `35` → `39` |
| 会 Node，想理解 Agent | `05` → `39` → `40` → `43` → `47` → `54` |
| 想读 Pi 源码，但不熟悉仓库 | `00` → `01` → `05` → `10` → `35` → `43` → `52` |

这里的 `05` 是第 5 章的“先看懂一次 Agent 请求”。它只用假数据，不需要 API Key。先看到终点长什么样，再补语言细节，后面读异步和源码时不容易迷路。

### 路线 A：零基础完整路线

按编号顺序读。先完成 `03` 到 `06` 和 `10` 到 `37`，再读 `39` 到 `61`，最后做 `69`、`78` 到 `89` 的服务化与实战章节。适合时间充足、想真正掌握 Agent 开发和 Node 全栈的读者。

### 路线 B：先理解 Agent，再补基础

先读 `00`、`01`、`05`、`39` 到 `49`，建立 Agent 心智模型；再回到 `06`、`10` 到 `37` 补 JavaScript、Node 和边界设计；最后读 `50` 到 `61`、`88`、`89` 对照源码并做实战。

### 路线 C：只读 Pi 源码

至少先读 `05`、`06`、`10`、`12`、`14`、`15`、`16`、`20`、`25`、`31`、`35`，然后按 `39`、`43`、`47`、`48`、`51`、`52`、`53`、`54`、`57` 的顺序阅读。遇到不熟悉的语法再回查基础章节。

## 建议学习方法

每章尽量按五步走：

1. 先读“本章目标”，知道这一章解决什么问题。
2. 运行前先预测输出、顺序或状态变化，再运行最小示例。
3. 故意改坏一个条件、路径或 `await`，观察真实报错和边界。
4. 回到源码，用本章给出的路径和符号定位真实实现。
5. 完成自测题或练习，能用自己的话复述机制，再进入下一章。

每章的自测都配有参考答案，默认收起。先自己回答，再点开对照；答案解释“为什么”，不只是一句结论。

不要一开始追求读完所有源码。先掌握一条完整链路：用户输入如何变成模型请求，模型如何产生工具调用，工具结果如何回到模型，Session 如何保存，界面如何收到事件。掌握这条链路后，其他模块都是在这条链路上增加能力。

## 章节地图

### 入口与项目

- [第 0 章 学习路线与时间安排](00-roadmap.md)
- [第 1 章 仓库地图与核心概念](01-project-map.md)
- [第 2 章 开发环境与第一次运行](02-dev-environment.md)
- [第 3 章 终端、命令与读代码的起步方法](03-terminal-and-reading-code.md)
- [第 4 章 第一次写 JavaScript](04-js-first-steps.md)
- [第 5 章 先看懂一次 Agent 请求](05-first-agent-request.md)
- [第 6 章 JavaScript 异步思维入门](06-js-asynchronous-thinking.md)

### 第一部分 JavaScript 基础

- [第 10 章 JavaScript 运行模型](10-js-runtime.md)
- [第 11 章 值、对象与 JSON](11-js-values-json.md)
- [第 12 章 函数、作用域与闭包](12-js-functions-closures.md)
- [第 13 章 常用语法与数据处理](13-js-syntax-destructuring.md)
- [第 14 章 ES Modules 模块系统](14-js-modules.md)
- [第 15 章 Promise 与异步组合](15-js-promises.md)
- [第 16 章 async/await 与并发顺序](16-js-async-await.md)
- [第 17 章 错误、类型与边界校验](17-js-errors-types.md)
- [第 18 章 类、this 与对象建模](18-js-classes-this.md)
- [第 19 章 给 JavaScript 开发者的 TypeScript](19-ts-for-js.md)

### 第二部分 Node.js 基础

- [第 20 章 Node 进程与事件循环](20-node-process-event-loop.md)
- [第 21 章 argv、环境变量与工作目录](21-node-argv-env-cwd.md)
- [第 22 章 文件系统 fs](22-node-fs.md)
- [第 23 章 path、URL 与文件定位](23-node-path-url.md)
- [第 24 章 Buffer、编码与二进制](24-node-buffer.md)
- [第 25 章 Stream、readline 与 JSONL](25-node-streams-jsonl.md)
- [第 26 章 child_process 子进程](26-node-child-process.md)
- [第 27 章 HTTP、JSON API 与 SSE](27-node-http-sse.md)
- [第 28 章 AbortSignal 与资源释放](28-node-abort-signals.md)
- [第 29 章 调试与性能分析](29-node-debug-performance.md)

### 第三部分 工程化

- [第 30 章 npm、package.json 与 workspaces](30-npm-workspaces.md)
- [第 31 章 TypeScript 项目与构建](31-typescript-project.md)
- [第 32 章 测试：node:test 与真实边界](32-testing.md)
- [第 33 章 Monorepo 构建顺序与包边界](33-monorepo-build.md)
- [第 34 章 安全、信任与沙箱](34-security-trust-sandbox.md)
- [第 35 章 Node 模块解析与包边界](35-node-modules-internals.md)
- [第 36 章 边界校验与错误设计](36-validation-error-design.md)
- [第 37 章 Node 日志与可观测性](37-node-logging-observability.md)

### 第四部分 Agent 原理

- [第 39 章 接入 Provider：从请求到 SDK 边界](39-llm-provider-integration.md)
- [第 40 章 LLM、Token 与消息](40-llm-basics.md)
- [第 41 章 Tool Calling 工具调用](41-tool-calling.md)
- [第 42 章 流式响应与事件](42-streaming-events.md)
- [第 43 章 逐步追踪 Agent Loop](43-agent-loop-trace.md)
- [第 44 章 工具执行、并发与拦截](44-tool-execution.md)
- [第 45 章 上下文组装与 Token 预算](45-context-assembly.md)
- [第 46 章 Steering、Follow-up 与 settled](46-steering-followup-settle.md)
- [第 47 章 Session 树与分支](47-session-tree.md)
- [第 48 章 Compaction 上下文压缩](48-compaction.md)
- [第 49 章 重试、恢复与幂等](49-retry-recovery.md)

### 第五部分 Pi 核心源码

- [第 50 章 pi-ai：模型与 Provider](50-pi-ai.md)
- [第 51 章 pi-agent-core：Agent 运行时](51-pi-agent-core.md)
- [第 52 章 coding-agent 启动流程](52-coding-agent-startup.md)
- [第 53 章 SessionManager 持久化](53-session-manager.md)
- [第 54 章 AgentSession 会话编排](54-agent-session.md)
- [第 55 章 System Prompt、Skill 与模板](55-system-prompt-skills.md)
- [第 56 章 内置工具](56-built-in-tools.md)
- [第 57 章 Extension 扩展系统](57-extensions.md)
- [第 58 章 MCP 客户端与工具暴露](58-mcp.md)
- [第 59 章 Codemode 代码模式](59-codemode.md)
- [第 60 章 TUI 终端界面](60-tui.md)
- [第 61 章 RPC、JSON 与 SDK](61-rpc-json-sdk.md)

### 第六部分 高级运行时

- [第 62 章 Durable 持久化执行](62-durable.md)
- [第 63 章 Chord 多进程对象运行时](63-chord.md)
- [第 64 章 p4：一人一个 Pi 服务](64-p4.md)
- [第 65 章 p2：实验性 Web UI](65-p2.md)
- [第 66 章 Env 远程执行环境](66-env.md)
- [第 67 章 Schema 与运行时校验](67-schema.md)
- [第 68 章 Telemetry 显式遥测](68-telemetry.md)
- [第 69 章 事件驱动服务设计](69-event-driven-services.md)

### 第七部分 Node 全栈

- [第 70 章 用 Node 写 HTTP 服务](70-http-server.md)
- [第 71 章 JSON API、认证与安全](71-http-api-auth.md)
- [第 72 章 SSE 与 WebSocket](72-sse-websocket.md)
- [第 73 章 JSONL 与 SQLite 持久化](73-persistence-sqlite-jsonl.md)
- [第 74 章 Worker、队列与进程隔离](74-workers-queues.md)
- [第 75 章 React UI 与流式渲染](75-react-ui.md)
- [第 76 章 编写 MCP Server](76-mcp-server.md)
- [第 77 章 部署、打包与运维](77-deploy-packaging.md)
- [第 78 章 Run 生命周期与状态机](78-run-lifecycle.md)
- [第 79 章 流、背压与事件缓冲](79-streams-backpressure.md)

### 第八部分 实战与查漏补缺

- [第 80 章 从零实现迷你 Agent](80-mini-agent.md)
- [第 81 章 给 Pi 写一个自定义工具](81-pi-custom-tool.md)
- [第 82 章 写一个 Pi Extension](82-pi-extension.md)
- [第 83 章 MCP Bridge 实战](83-mcp-bridge.md)
- [第 84 章 最小全栈 Agent 应用](84-fullstack-agent.md)
- [第 85 章 调试与故障排查](85-debugging.md)
- [第 86 章 源码阅读地图](86-source-reading-map.md)
- [第 87 章 分级练习册](87-exercises.md)
- [第 88 章 实战：写一个 JSONL CLI Agent](88-cli-jsonl-agent.md)
- [第 89 章 实战：写一个 HTTP + SSE Agent Server](89-http-agent-server.md)

### 附录

- [第 90 章 术语表](90-glossary.md)
- [第 91 章 命令速查](91-commands.md)
- [第 92 章 常见问题](92-faq.md)
- [第 93 章 主题索引](93-index.md)

## 约定

- `命令`、`路径`、`环境变量`、`代码标识符`使用行内代码格式。
- 流程图、时序图、状态图和架构图统一使用 Mermaid；命令、JSON、JSONL、目录树和源码清单保留普通代码块。
- 代码块尽量给出完整可运行上下文；只展示片段时会说明省略了什么。
- “源码位置”指向工作区相对路径。行号会随代码变化，优先搜索符号名。
- 标注 `Experimental` 的包或应用不是稳定主干，学习时可以读，但不要把其 API 当作长期保证。
- 不要求你使用付费模型。Agent 原理章节使用假数据或本地 mock；真实 Provider 调用只在你有凭证时进行。
- 不伪造模型输出。示例输出会标明“示意”或使用可预测的本地数据。

## 手册之外

Pi 的公开文档在 `packages/coding-agent/docs/`。本手册是学习路线，不替代这些参考文档。遇到接口细节时，优先看源码导出的 TypeScript 类型和对应文档：

- `packages/coding-agent/docs/how-pi-works.md`
- `packages/coding-agent/docs/sessions.md`
- `packages/coding-agent/docs/session-format.md`
- `packages/coding-agent/docs/extensions.md`
- `packages/coding-agent/docs/rpc.md`
- `packages/coding-agent/docs/sdk.md`
- `packages/agent/README.md`
- `packages/ai/README.md`

下一步从 [第 0 章 学习路线](00-roadmap.md) 开始，或直接读 [第 1 章 仓库地图](01-project-map.md)。
