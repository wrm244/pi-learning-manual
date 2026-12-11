---
title: "第 93 章 主题索引"
description: "第 93 章 主题索引 —— Pi Agent 学习手册章节"
---

# 第 93 章 主题索引

## 使用说明

本章按主题组织全部章节，便于查漏补缺。第一次学习仍建议按编号顺序或 `README.md` 的三条路线阅读。

## 入门与路线

| 主题 | 章节 |
|---|---|
| 学习路线与时间安排 | [第 0 章](00-roadmap.md) |
| 仓库地图与核心概念 | [第 1 章](01-project-map.md) |
| 开发环境与第一次运行 | [第 2 章](02-dev-environment.md) |
| 终端、命令与读代码 | [第 3 章](03-terminal-and-reading-code.md) |
| 第一次写 JavaScript | [第 4 章](04-js-first-steps.md) |
| 先看懂一次 Agent 请求 | [第 5 章](05-first-agent-request.md) |
| JavaScript 异步思维 | [第 6 章](06-js-asynchronous-thinking.md) |

## JavaScript

| 主题 | 章节 |
|---|---|
| 运行模型、事件循环、异步顺序 | [第 10 章](10-js-runtime.md) |
| 值、对象、JSON、引用 | [第 11 章](11-js-values-json.md) |
| 函数、作用域、闭包 | [第 12 章](12-js-functions-closures.md) |
| 解构、展开、可选链 | [第 13 章](13-js-syntax-destructuring.md) |
| ES Modules | [第 14 章](14-js-modules.md) |
| Promise | [第 15 章](15-js-promises.md) |
| `async/await` 与并发 | [第 16 章](16-js-async-await.md) |
| 错误、类型、边界校验 | [第 17 章](17-js-errors-types.md) |
| 类、`this`、对象建模 | [第 18 章](18-js-classes-this.md) |
| 给 JavaScript 开发者的 TypeScript | [第 19 章](19-ts-for-js.md) |

## Node.js

| 主题 | 章节 |
|---|---|
| 进程与事件循环 | [第 20 章](20-node-process-event-loop.md) |
| `argv`、环境变量、`cwd` | [第 21 章](21-node-argv-env-cwd.md) |
| 文件系统 `fs` | [第 22 章](22-node-fs.md) |
| `path`、URL、文件定位 | [第 23 章](23-node-path-url.md) |
| Buffer、编码、二进制 | [第 24 章](24-node-buffer.md) |
| Stream、`readline`、JSONL | [第 25 章](25-node-streams-jsonl.md) |
| `child_process` 子进程 | [第 26 章](26-node-child-process.md) |
| HTTP、JSON API、SSE | [第 27 章](27-node-http-sse.md) |
| `AbortSignal` 与资源释放 | [第 28 章](28-node-abort-signals.md) |
| 调试与性能分析 | [第 29 章](29-node-debug-performance.md) |

## 工程化

| 主题 | 章节 |
|---|---|
| npm、`package.json`、workspaces | [第 30 章](30-npm-workspaces.md) |
| TypeScript 项目与构建 | [第 31 章](31-typescript-project.md) |
| 测试与真实边界 | [第 32 章](32-testing.md) |
| Monorepo 构建顺序 | [第 33 章](33-monorepo-build.md) |
| 安全、信任、沙箱 | [第 34 章](34-security-trust-sandbox.md) |
| Node 模块解析与包边界 | [第 35 章](35-node-modules-internals.md) |
| 边界校验与错误设计 | [第 36 章](36-validation-error-design.md) |
| Node 日志与可观测性 | [第 37 章](37-node-logging-observability.md) |

## Agent 原理

| 主题 | 章节 |
|---|---|
| Provider 接入与 SDK 边界 | [第 39 章](39-llm-provider-integration.md) |
| LLM、Token、消息 | [第 40 章](40-llm-basics.md) |
| Tool Calling | [第 41 章](41-tool-calling.md) |
| 流式响应与事件 | [第 42 章](42-streaming-events.md) |
| 逐步追踪 Agent Loop | [第 43 章](43-agent-loop-trace.md) |
| 工具执行、并发、拦截 | [第 44 章](44-tool-execution.md) |
| 上下文组装与 Token 预算 | [第 45 章](45-context-assembly.md) |
| Steering、Follow-up、settled | [第 46 章](46-steering-followup-settle.md) |
| Session 树与分支 | [第 47 章](47-session-tree.md) |
| Compaction | [第 48 章](48-compaction.md) |
| 重试、恢复、幂等 | [第 49 章](49-retry-recovery.md) |

## Pi 核心源码

| 主题 | 章节 |
|---|---|
| `pi-ai`：模型与 Provider | [第 50 章](50-pi-ai.md) |
| `pi-agent-core`：Agent 运行时 | [第 51 章](51-pi-agent-core.md) |
| `coding-agent` 启动流程 | [第 52 章](52-coding-agent-startup.md) |
| `SessionManager` 持久化 | [第 53 章](53-session-manager.md) |
| `AgentSession` 会话编排 | [第 54 章](54-agent-session.md) |
| System Prompt、Skill、模板 | [第 55 章](55-system-prompt-skills.md) |
| 内置工具 | [第 56 章](56-built-in-tools.md) |
| Extension 扩展系统 | [第 57 章](57-extensions.md) |
| MCP 客户端与工具暴露 | [第 58 章](58-mcp.md) |
| Codemode | [第 59 章](59-codemode.md) |
| TUI 终端界面 | [第 60 章](60-tui.md) |
| RPC、JSON、SDK | [第 61 章](61-rpc-json-sdk.md) |

## 高级运行时

| 主题 | 章节 |
|---|---|
| Durable 持久化执行 | [第 62 章](62-durable.md) |
| Chord 多进程对象运行时 | [第 63 章](63-chord.md) |
| p4：一人一个 Pi 服务 | [第 64 章](64-p4.md) |
| p2：实验性 Web UI | [第 65 章](65-p2.md) |
| Env 远程执行环境 | [第 66 章](66-env.md) |
| Schema 与运行时校验 | [第 67 章](67-schema.md) |
| Telemetry 显式遥测 | [第 68 章](68-telemetry.md) |
| 事件驱动服务设计 | [第 69 章](69-event-driven-services.md) |

## Node 全栈

| 主题 | 章节 |
|---|---|
| 用 Node 写 HTTP 服务 | [第 70 章](70-http-server.md) |
| JSON API、认证、安全 | [第 71 章](71-http-api-auth.md) |
| SSE 与 WebSocket | [第 72 章](72-sse-websocket.md) |
| JSONL 与 SQLite 持久化 | [第 73 章](73-persistence-sqlite-jsonl.md) |
| Worker、队列、进程隔离 | [第 74 章](74-workers-queues.md) |
| React UI 与流式渲染 | [第 75 章](75-react-ui.md) |
| 编写 MCP Server | [第 76 章](76-mcp-server.md) |
| 部署、打包、运维 | [第 77 章](77-deploy-packaging.md) |
| Run 生命周期与状态机 | [第 78 章](78-run-lifecycle.md) |
| 流、背压与事件缓冲 | [第 79 章](79-streams-backpressure.md) |

## 实战与查漏补缺

| 主题 | 章节 |
|---|---|
| 从零实现迷你 Agent | [第 80 章](80-mini-agent.md) |
| 给 Pi 写自定义工具 | [第 81 章](81-pi-custom-tool.md) |
| 写一个 Pi Extension | [第 82 章](82-pi-extension.md) |
| MCP Bridge 实战 | [第 83 章](83-mcp-bridge.md) |
| 最小全栈 Agent 应用 | [第 84 章](84-fullstack-agent.md) |
| 调试与故障排查 | [第 85 章](85-debugging.md) |
| 源码阅读地图 | [第 86 章](86-source-reading-map.md) |
| 分级练习册 | [第 87 章](87-exercises.md) |
| JSONL CLI Agent 实战 | [第 88 章](88-cli-jsonl-agent.md) |
| HTTP + SSE Agent Server 实战 | [第 89 章](89-http-agent-server.md) |

## 附录

| 主题 | 章节 |
|---|---|
| 术语表 | [第 90 章](90-glossary.md) |
| 命令速查 | [第 91 章](91-commands.md) |
| 常见问题 | [第 92 章](92-faq.md) |
| 主题索引 | 本章 |

### 索引有三种用法

1. **按编号顺序**：第一次学习走 `README.md` 的三条路线，编号就是设计好的坡度。

2. **按主题跳转**：在“主题索引”表里找到关键词，直接进入对应章节；适合已经知道概念名、只想补一个点的情况。

3. **按问题跳转**：在“按问题查”里描述症状，例如“我的程序卡住了”，沿链接依次排查相关章节。

三种用法可以叠加：先按问题跳转定位到某一章，再按主题索引补齐前后章节。不要把索引当成“随机挑一章读”的目录。

### 链接断了怎么办

章节文件名严格按 `NN-slug.md` 命名。若点击后 404，先核对文件是否存在、编号是否变化；仓库中另有 `93-index.md` 之外的总目录时，以 `README.md` 与实际文件为准。

读源码相关内容时不要依赖本章给出的行号，用符号名搜索；行号会随提交漂移。

## 按问题查

### 我想先理解一次 Agent 请求

[第 5 章](05-first-agent-request.md) -> [第 39 章](39-llm-provider-integration.md) -> [第 40 章](40-llm-basics.md) -> [第 43 章](43-agent-loop-trace.md) -> [第 47 章](47-session-tree.md) -> [第 54 章](54-agent-session.md)

### 我想理解 Agent 为什么循环

[第 5 章](05-first-agent-request.md) -> [第 40 章](40-llm-basics.md) -> [第 41 章](41-tool-calling.md) -> [第 43 章](43-agent-loop-trace.md) -> [第 80 章](80-mini-agent.md)

### 我想知道工具结果去了哪里

[第 44 章](44-tool-execution.md) -> [第 45 章](45-context-assembly.md) -> [第 53 章](53-session-manager.md) -> [第 56 章](56-built-in-tools.md)

### 我想理解 Session 恢复和分支

[第 47 章](47-session-tree.md) -> [第 53 章](53-session-manager.md) -> [第 54 章](54-agent-session.md)

### 我想写扩展或工具

[第 57 章](57-extensions.md) -> [第 81 章](81-pi-custom-tool.md) -> [第 82 章](82-pi-extension.md)

### 我想连接 MCP

[第 58 章](58-mcp.md) -> [第 76 章](76-mcp-server.md) -> [第 83 章](83-mcp-bridge.md)

### 我想做 Web 全栈

[第 27 章](27-node-http-sse.md) -> [第 69 章](69-event-driven-services.md) -> [第 70 章](70-http-server.md) -> [第 72 章](72-sse-websocket.md) -> [第 73 章](73-persistence-sqlite-jsonl.md) -> [第 78 章](78-run-lifecycle.md) -> [第 79 章](79-streams-backpressure.md) -> [第 84 章](84-fullstack-agent.md) -> [第 89 章](89-http-agent-server.md)

### 我的程序卡住了

[第 46 章](46-steering-followup-settle.md) -> [第 85 章](85-debugging.md) -> [第 92 章](92-faq.md)

### 我想读源码

[第 86 章](86-source-reading-map.md) -> [第 50 章](50-pi-ai.md) -> [第 51 章](51-pi-agent-core.md) -> [第 54 章](54-agent-session.md) -> [第 88 章](88-cli-jsonl-agent.md) -> [第 89 章](89-http-agent-server.md)

## 返回

- [手册首页](README.md)
- [学习路线](00-roadmap.md)
- [术语表](90-glossary.md)
