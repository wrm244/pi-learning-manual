---
title: "第 92 章 常见问题"
description: "第 92 章 常见问题 —— Pi Agent 学习手册章节"
---

# 第 92 章 常见问题

## 学习顺序

### 问：我只会一点 JavaScript，应该从哪里开始？

从 `10` 到 `19` 开始，至少掌握值、对象、函数、闭包、模块、Promise 和 `async/await`。然后读 `20` 到 `29` 的 Node 基础，再进入 `40` 到 `49` 的 Agent 原理。

不要一开始读 `agent-loop.ts`。先能手写一个 fake model 的工具循环，再读真实实现会轻松很多。

### 问：可以跳过 TypeScript 吗？

可以暂时跳过语法细节，但不能完全跳过类型阅读。Pi 的接口、事件和 Session entry 都用类型定义。至少要学会：

- `interface` 和 `type`。
- 联合类型与字面量类型。
- 泛型的基本读法。
- `readonly` 和可选字段。

读不懂实现时，先读类型定义。

### 问：先读 Pi 还是先学 Agent 原理？

建议先读 `40` 到 `46`，建立“消息、工具调用、流式事件、循环、settle”的心智模型，再读 `50` 到 `61` 对照源码。

## 没有 API Key 怎么学

### 问：没有模型凭证能学吗？

能。以下内容都不需要真实 Provider：

- JavaScript 和 Node 基础。
- Session 文件格式与树结构。
- Agent Loop 的 fake model 示例。
- 工具参数校验和结果转换。
- Extension 加载、命令和权限 gate。
- MCP 工具发现与桥接。
- HTTP、SSE、JSONL 全栈示例。

只有真实模型调用需要凭证。不要为了学习伪造 API key 或调用付费接口。

### 问：如何避免产生费用？

- 使用 fake model 或本地 mock。
- 不运行真实 Provider 请求。
- 需要真实调用时，选最小模型和最短提示。
- 设置预算和用量监控。
- 不在循环里无条件重试。

## Agent 行为

### 问：模型为什么不调用工具？

常见原因：

1. 工具没有出现在当前 loadout。
2. 工具描述不清楚。
3. 参数 schema 让模型难以填写。
4. 用户提示没有明确要求使用工具。
5. 模型选择了直接回答。
6. 工具被权限 gate 阻止。

先确认工具已注册并声明给模型，再改描述和提示。工具注册成功不等于模型一定调用。

### 问：为什么 `agent_end` 之后还有事件？

`agent_end` 只表示一次低层 run 结束。之后可能还有：

- 自动重试。
- compaction。
- 队列中的 steering / follow-up。
- branch summary。
- 扩展注入的消息。

需要最终完成信号时等待 `agent_settled`。

### 问：`agent_settled` 是什么？

Pi 确认当前不会自动继续工作时发出的事件。它可能出现在一次或多次 `agent_end` 之后。客户端关闭连接、销毁 Session 或返回最终结果前，应等待它。

### 问：steering 和 follow-up 有什么区别？

- steering：插入当前正在进行的运行，尝试改变方向。
- follow-up：等当前 run 结束后再处理。

streaming 时调用 `prompt()` 必须明确指定其中一种行为。

### 问：为什么工具结果没有回到模型？

检查：

1. `toolCallId` 是否匹配。
2. result `content` 是否为空。
3. 是否被 `context_edit` 或 compaction 移除。
4. 是否写到了错误的 branch。
5. 是否在工具执行前就结束了 run。

### 问：工具抛错会让进程崩溃吗？

通常不会。工具 `execute()` 抛出的错误会转换成 `isError: true` 的 tool result。协议错误、未捕获的顶层异常和进程级错误仍可能让进程退出。

## Session

### 问：Session 文件在哪里？

默认在：

```text
~/.pi/agent/sessions/
```

按工作目录分组。可以用 `--session-dir` 或 `PI_CODING_AGENT_SESSION_DIR` 覆盖。

### 问：branch 和 fork 有什么区别？

- branch：在当前 Session 文件内移动 `leafId`，不删除历史。
- fork：创建新 Session 文件，复制指定路径或从某个点开始。

### 问：为什么恢复后看不到所有历史？

模型只看到当前 leaf 回溯出的 active branch。文件里可能还有其他分支，但它们不进入当前上下文。

### 问：Compaction 会删除旧消息吗？

不会。它追加一个 `compaction` entry，改变下一次投影，原始 entry 仍保留。

### 问：`custom` 和 `custom_message` 有什么区别？

- `custom`：不进入模型上下文，适合扩展状态和审计。
- `custom_message`：会转换成 user message，进入模型上下文。

## Extension 与安全

### 问：扩展为什么不加载？

检查：

1. 路径和文件名。
2. 是否 `export default function`。
3. 是否有语法或运行时错误。
4. 项目是否已 trust。
5. 是否与已有名字冲突。
6. 修改后是否 `/reload`。

### 问：project trust 是什么？

它决定是否读取项目设置、项目扩展和项目资源。它不是沙箱，不会限制扩展访问文件、进程或网络。

### 问：如何安全使用 MCP？

- 只连接可信 Server。
- 优先只读工具。
- 限制输出大小。
- 传递 `AbortSignal` 和超时。
- 使用容器、低权限账户或远程环境做隔离。
- 不把 Server 返回的文本直接当命令执行。

### 问：扩展 gate 能替代沙箱吗？

不能。字符串匹配只能减少误操作，无法覆盖 shell 语法、脚本文件和间接执行。强隔离需要操作系统或容器边界。

## 全栈与运维

### 问：SSE 本地正常，线上卡住怎么办？

优先检查反向代理：

- 是否缓冲响应。
- 是否压缩 `text/event-stream`。
- 是否超时。
- 是否缺少 `X-Accel-Buffering: no`。
- 是否定期发送心跳。

### 问：SQLite 报 busy 怎么办？

- 缩短写事务。
- 设置 `busy_timeout`。
- 使用 WAL。
- 避免多个进程同时写。
- 写失败可重试，并保证业务幂等。

### 问：Worker 为什么不退出？

通常是资源未释放：`setInterval`、HTTP server、socket、子进程、`MessagePort` 或未取消的 Promise。检查清理逻辑。

### 问：RPC 客户端 JSON 解析失败怎么办？

先把 stdout 原样保存，逐行解析，找到第一条不合法记录。最常见原因是扩展或依赖把普通日志写到了 stdout。RPC 的诊断必须走 stderr。

### 问：什么时候该用 SSE，什么时候该用 WebSocket？

- 只需要服务器推送事件：SSE。
- 需要双向实时通信：WebSocket。
- Agent 事件流通常用 SSE 就够。

## 源码阅读

### 问：读源码应该先读哪个文件？

先读 `packages/coding-agent/src/main.ts`，再读 `agent-session.ts` 的 `prompt()` / `_startRun()`，然后进入 `agent-loop.ts`。Session 和工具按需展开。

### 问：为什么不要依赖行号？

代码会变化，行号很快失效。用符号名搜索：

```bash
rg -n "class AgentSession" packages/coding-agent/src
rg -n "function agentLoop" packages/agent/src
```

### 问：为什么不要从 TUI 或 Chord 开始？

它们是外围或高级模块。先理解一次请求的主链路，再读渲染和分布式运行时，成本低得多。

## 按症状查答案

### 问：为什么我把日志打到 stdout 后客户端就解析失败？

RPC、JSON 等模式的 stdout 是协议通道，客户端逐行 `JSON.parse`。任何非 JSON 行都会破坏解析。把诊断信息写到 stderr，协议流里只留帧。

### 问：为什么取消之后工具还在跑？

取消通常是协作式的：先设置标志、发 `AbortSignal`，工具在下一次检查点停止。只有取消完成事件出现，才能认为工作真的结束；`agent_end` 也不等于最终空闲。

### 问：Session 恢复后为什么只剩一部分消息？

恢复展示的是 `leafId` 指向的分支回溯，不是文件里的全部 entry。先打印 `leafId` 与 `getBranch()`，确认自己看的是哪条路径。

### 问：为什么本地 SSE 正常，部署后卡住？

多半是代理缓冲、`text/event-stream` 被压缩、idle timeout 太短或缺 `no-cache` 响应头。加上注释心跳并核对中间层配置。

### 问：扩展拦住了调用，还需要沙箱吗？

需要。扩展 gate 是进程内的检查点，挡不住已授予工具自身的权限、外部 MCP Server 或逃逸的进程；沙箱与最小权限配置是另一层边界。

## 下一章

下一章是主题索引，按概念、源码、API、实战、调试和安全组织。
