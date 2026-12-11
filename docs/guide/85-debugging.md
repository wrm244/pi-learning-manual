---
title: "第 85 章 调试与故障排查"
description: "Agent 系统的故障经常跨越多层：浏览器、HTTP、SSE、Agent Loop、Provider、工具、Session 文件和子进程。本章给出一套可重复的排查方法：先确定故障在哪一层，再读对应源码；用最小输入复现，不用完整会话猜测；…"
---

# 第 85 章 调试与故障排查

## 本章目标

Agent 系统的故障经常跨越多层：浏览器、HTTP、SSE、Agent Loop、Provider、工具、Session 文件和子进程。本章给出一套可重复的排查方法：

- 先确定故障在哪一层，再读对应源码。
- 用最小输入复现，不用完整会话猜测。
- 区分“没有输出”“输出延迟”“输出丢失”“进程挂起”。
- 用事件、日志和文件验证假设。
- 避免把安全问题和普通 bug 混在一起。

## 排查原则

1. 先观察，不先改代码。
2. 一次只验证一个假设。
3. 先缩小输入，再缩小系统。
4. 先看边界，再看实现。
5. 先确认事件顺序，再确认业务逻辑。
6. 不用“重启试试”代替原因分析。

边界包括：

- TTY 与非 TTY。
- stdin/stdout/stderr。
- HTTP 请求与响应。
- SSE 连接与事件。
- Agent Loop 与产品编排层。
- Pi 进程与工具子进程。
- Session 内存状态与磁盘文件。

### 排查像按楼层找漏水

故障可能落在浏览器、HTTP、SSE、Agent Loop、Provider、工具、Session 文件或子进程。先确定是哪一层，再读对应源码；先查边界（协议、文件、事件顺序），再查实现细节。

一次只验证一个假设：把完整会话缩成最小输入，用事件、日志和落盘文件作证据。

## 分层地图

```mermaid
flowchart TD
    UI["TUI / Web / IDE"] --> Mode["interactive / print / json / rpc / SDK"]
    Mode --> Session["AgentSession"]
    Session --> Agent["Agent Loop"]
    Agent --> Provider["Provider / 模型"]
    Agent --> Tool["工具执行"]
    Tool --> Process["子进程 / 文件 / 网络 / MCP"]
    Session --> Store["Session JSONL"]
    Store --> Disk["磁盘"]
```

排查时先问：故障发生在哪条边？

- UI 没显示，但事件有：渲染层。
- 事件没有，但 Provider 有响应：Agent 事件映射。
- Provider 没响应：认证、网络、请求参数。
- 工具有输出，但模型没收到：tool result 转换或上下文投影。
- 文件有记录，但恢复后看不到：branch、leaf 或 projection。

## 总决策树

```mermaid
flowchart TD
    Start["出现问题"] --> Output{"有输出吗?"}
    Output -->|完全没有| Process{"进程还在?"}
    Process -->|不在| Exit["看退出码 / stderr"]
    Process -->|在| Wait["看是否卡在认证 / 网络 / 工具"]
    Output -->|有但不对| Layer{"哪一层不对?"}
    Layer -->|UI| Render["检查事件与渲染"]
    Layer -->|Agent| Loop["检查事件顺序与 stopReason"]
    Layer -->|Tool| Exec["检查参数、权限、子进程"]
    Layer -->|Session| Store["检查 branch / entry / projection"]
    Layer -->|HTTP/SSE| Wire["检查响应头、缓冲、断线"]
```

### 四种症状不可混为一谈

| 症状 | 先查 |
|---|---|
| 完全没有输出 | 入口、认证、是否被拦下 |
| 输出延迟 | 代理缓冲、心跳、背压 |
| 输出丢失 | 事件顺序、id 去重、文件尾行 |
| 进程挂起 | 子进程、AbortSignal、未清理监听 |

RPC 的 stdout 原样落盘逐行解析，能快速定位污染行；Session 分支异常先打印 `leafId`、`getBranch()`、`getEntries()`；SSE 线上卡住先怀疑代理缓冲和 idle timeout。

## 症状速查

| 症状 | 优先检查 |
|---|---|
| `pi --print` 没有输出 | 是否自动进入 print、Provider 认证、stderr |
| 交互界面卡住 | 是否在等工具、网络、认证或 UI 对话框 |
| 模型反复调用同一工具 | tool result 是否回填、是否被截断、stopReason |
| `agent_end` 后还有事件 | 重试、compaction、队列、follow-up |
| Session 恢复后分支不对 | `leafId`、`branch()`、`getBranch()` |
| fork 后看不到旧消息 | fork 复制的是指定路径，不是整个文件 |
| RPC 客户端解析失败 | stdout 是否混入日志 |
| SSE 本地正常线上卡住 | 代理缓冲、压缩、超时 |
| SQLite `SQLITE_BUSY` | 并发写、事务过长、WAL 配置 |
| Worker 不退出 | 未清理 timer、socket、子进程 |
| MCP 连接失败 | command、cwd、env、协议版本 |
| 扩展没加载 | 路径、默认导出、project trust、加载错误 |

## 一、完全没有输出

先确认模式：

```bash
pi --help
pi --print "Say hello"
pi --mode json "Say hello"
```

`main.ts` 的模式选择：

```ts
if (parsed.mode === "rpc") return "rpc";
if (parsed.mode === "json") return "json";
if (parsed.print || !stdinIsTTY || !stdoutIsTTY) return "print";
return "interactive";
```

因此以下情况会自动进入 print：

- stdin 不是 TTY。
- stdout 不是 TTY。
- 显式传了 `--print`。

如果在脚本里把 stdout 重定向到文件，却期待 TUI，行为会不符合预期。需要 TUI 时使用真正的终端；需要机器读取时显式使用 `--mode json`。

检查顺序：

1. 进程是否退出，退出码是多少。
2. stderr 是否有认证或网络错误。
3. Provider、模型名是否正确。
4. 是否设置了 `--no-session` 或错误的 session 目录。
5. 是否在等待工具权限确认。

```bash
pi --print "hello" > /tmp/out.txt 2> /tmp/err.txt
echo $?
cat /tmp/err.txt
```

不要把 stdout 和 stderr 混在一起判断。print 模式的最终文本走 stdout，诊断通常走 stderr。

## 二、进程挂起

挂起不等于死锁。Agent 可能在：

- 等待 Provider 网络响应。
- 等待工具子进程。
- 等待 MCP Server。
- 等待用户确认。
- 等待 compaction 或 retry。
- 等待队列中的下一条消息。

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Streaming: prompt
    Streaming --> Tool: toolCall
    Tool --> Streaming: toolResult
    Streaming --> Retry: 可重试错误
    Retry --> Streaming
    Streaming --> Compact: 上下文超限
    Compact --> Streaming
    Streaming --> Settled: 无后续工作
    Settled --> Idle
```

排查方法：

1. 用 `--mode json` 观察事件停在哪一步。
2. 看最后一个事件是 `tool_execution_start` 还是 Provider 请求。
3. 如果是工具，检查子进程是否仍在运行。
4. 如果是认证，检查环境变量和 credential store。
5. 如果是 UI，检查是否有未关闭的对话框。

不要只看“没有新输出”。流式模型可能长时间没有 text delta，但仍然在处理 thinking 或工具参数。

## 三、模型反复调用同一工具

常见原因：

1. tool result 没有回填到下一次请求。
2. tool result 被转换成空内容。
3. 工具返回 `isError: true`，但错误信息不可操作。
4. 模型认为任务未完成，因为结果缺少关键字段。
5. 工具被权限 gate 阻止，但没有告诉模型原因。
6. `stopReason` 是 `length`，工具调用被截断。

检查事件顺序：

```mermaid
sequenceDiagram
    participant M as Model
    participant A as Agent
    participant T as Tool
    M->>A: toolCall(id=call-1)
    A->>T: execute(call-1)
    T-->>A: result
    A->>M: toolResult(toolCallId=call-1)
    M->>A: 下一次请求
```

如果第二次请求里没有 `toolCallId` 对应的 tool result，模型会认为工具从未执行。

检查：

- `toolCallId` 是否一致。
- result `content` 是否为空。
- 是否被 `context_edit` 或 compaction 移除。
- 是否在错误的 branch 上。

## 四、`agent_end` 之后还有工作

`agent_end` 只表示一次低层 Agent run 结束。之后仍可能有：

- 自动重试。
- overflow compaction。
- threshold compaction。
- 队列中的 steering / follow-up。
- branch summary。
- 扩展注入的消息。

客户端要等待 `agent_settled`：

```mermaid
flowchart TD
    AgentEnd["agent_end"] --> Post["retry / compaction / queue"]
    Post --> Again["可能再次 agent_start"]
    Again --> Idle["没有后续工作"]
    Idle --> BeforeSettle["agent_before_settle"]
    BeforeSettle --> Settled["agent_settled"]
```

如果客户端在 `agent_end` 就关闭 SSE 或销毁 Session，后续事件会丢失。

## 五、Session 分支异常

Session 是追加式树。当前 `leafId` 决定 active branch。

检查：

```ts
sessionManager.getLeafId();
sessionManager.getBranch();
sessionManager.getEntries();
```

常见问题：

- `branch()` 只移动 leaf，不删除历史。看到旧 entry 仍在文件里是正常的。
- `resetLeaf()` 回到第一条消息之前，不是删除文件。
- `createBranchedSession()` 复制指定路径到新文件，不是复制整个树。
- 恢复后看到的是 leaf 回溯路径，不是所有 entry。

```mermaid
flowchart TD
    Root["root"] --> A["entry A"]
    A --> B["entry B"]
    A --> C["entry C"]
    B --> D["entry D"]
    C --> E["entry E"]
    D --> Leaf1["leaf = D<br/>branch: A-B-D"]
    E --> Leaf2["leaf = E<br/>branch: A-C-E"]
```

如果恢复后上下文不对，先打印当前 leaf 和 branch，不要先怀疑模型。

## 六、认证失败

检查顺序：

1. Provider 名称是否与模型匹配。
2. 环境变量是否存在。
3. credential store 是否登录。
4. OAuth token 是否过期。
5. 代理、防火墙和证书是否拦截。
6. 请求的模型是否在目录中。

```bash
pi auth check
pi auth login
pi --help
```

不要把 API key 写进仓库、日志或错误消息。排查时只打印“是否存在”，不要打印值。

## 七、TUI 显示异常

TUI 问题先区分：

- 数据没到：Agent 或 Provider 问题。
- 数据到了但没渲染：组件或差分渲染问题。
- 终端状态坏了：备用屏、光标、鼠标模式未恢复。

检查：

1. 用 `--mode json` 看事件是否正常。
2. 缩小终端尺寸，观察换行和截断。
3. 检查自定义组件是否在 `dispose()` 中释放资源。
4. 检查扩展是否修改了 footer/header。
5. 在另一个终端运行，排除终端模拟器问题。

不要在 TUI 渲染函数里做阻塞 I/O。`Component.render(width)` 应该快速返回字符串数组。

## 八、RPC stdout 被污染

RPC 的 stdout 只允许 JSONL 协议记录。以下写法会破坏协议：

```ts
console.log("debug"); // 错：写到 stdout
```

正确做法：

```ts
console.error("debug"); // 诊断走 stderr
```

症状：

- 客户端 JSON 解析失败。
- response 和 event 错位。
- 偶发“Unexpected token”错误。

```mermaid
flowchart LR
    Client["RPC Client"] -->|stdin JSONL| Pi["Pi RPC"]
    Pi -->|stdout JSONL| Client
    Pi -->|stderr 诊断| Log["日志"]
    Pi -.->|错误: 普通日志| Client
```

排查：

1. 把 stdout 原样写入文件。
2. 逐行 `JSON.parse`。
3. 找到第一条不合法行，定位来源。
4. 检查扩展、工具、依赖是否直接 `console.log`。

## 九、print 模式提前退出

print 模式只运行一次并输出最终文本。它不会等待后续交互，也不应该期待 TUI 事件。

常见错误：

- 在 print 模式里调用 `ctx.ui.confirm()`。
- 扩展假设 `ctx.hasUI === true`。
- 依赖后台 timer 在进程退出后继续运行。
- 把 `agent_end` 当成 print 完成信号。

扩展应检查：

```ts
if (!ctx.hasUI) {
  return { block: true, reason: "no UI for confirmation" };
}
```

print 模式应该走无交互路径，而不是等待一个永远不会出现的对话框。

## 十、AbortSignal 没有传递

症状：

- 用户取消后工具还在跑。
- HTTP 请求已经断开，子进程还在写文件。
- Agent 已 abort，MCP 调用仍挂起。

检查链：

```mermaid
flowchart TD
    Abort["Agent abort"] --> Tool["tool execute(signal)"]
    Tool --> MCP["client.callTool({ signal })"]
    Tool --> FS["fs.readFile({ signal })"]
    Tool --> Child["child.kill()"]
    MCP --> Fetch["fetch({ signal })"]
```

任何一层丢掉 `signal`，取消都会失效。

排查：

1. `execute()` 是否接收 `signal`。
2. 是否把 `signal` 传给底层 API。
3. 是否在 catch 中吞掉了 `AbortError`。
4. 是否在 abort 后仍写入结果。

## 十一、子进程泄漏

常见原因：

- 只 kill 父进程，没有 kill 进程组。
- 子进程忽略了 SIGTERM。
- stdin 没有关闭。
- 管道没有消费，子进程阻塞在写。
- 退出时没有等待清理。

检查：

```bash
ps -ef | rg "your-command"
```

Node 侧：

```ts
child.kill("SIGTERM");
setTimeout(() => child.kill("SIGKILL"), 2_000).unref();
```

需要杀整个进程组时，使用负 PID（仅 POSIX）：

```ts
process.kill(-child.pid, "SIGTERM");
```

Windows 没有 POSIX 信号，通常需要 `taskkill /T /F`。Pi 的 `StdioTransport` 已经处理了这些平台差异。

## 十二、SSE 本地正常，线上卡住

常见原因：

1. 反向代理缓冲响应。
2. 代理压缩 `text/event-stream`。
3. 代理超时短于心跳间隔。
4. 响应头缺少 `no-cache`。
5. CDN 不支持长连接。

需要的响应头：

```http
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-cache, no-transform
Connection: keep-alive
X-Accel-Buffering: no
```

还要：

- 定期发送注释心跳。
- 不设置 `Content-Length`。
- 不在事件之间做长时间阻塞。
- 检查代理的 idle timeout。

## 十三、JSONL 损坏

症状：

- 读取 Session 时抛 `JSON.parse` 错误。
- 最后一行不完整。
- 进程崩溃后文件尾部截断。

排查：

1. 逐行解析，定位行号。
2. 检查文件是否以换行结尾。
3. 检查是否有并发写。
4. 检查磁盘是否满。

恢复原则：

- 不要直接覆盖原文件。
- 先备份。
- 只丢弃无法解析的尾部行，或明确标记损坏。
- 不要静默跳过中间损坏行，否则会改变会话语义。

## 十四、SQLite busy 或锁等待

常见原因：

- 多个写事务并发。
- 事务中做网络请求。
- 没有设置 busy timeout。
- 长读事务阻塞 checkpoint。

排查：

1. 确认是否使用 WAL。
2. 确认写事务是否短。
3. 确认连接是否复用。
4. 确认是否有未关闭的 statement。
5. 确认是否多个进程写同一个数据库。

原则：

- 单写者或明确分片。
- 事务只包数据库操作。
- 设置合理的 `busy_timeout`。
- 写失败要可重试，并保证业务幂等。

## 十五、Worker 不退出

Worker 不退出通常不是线程问题，而是资源没有释放：

- `setInterval`。
- 未关闭的 HTTP server。
- 未销毁的 socket。
- 未清理的 `MessagePort`。
- 未结束的子进程。
- 未取消的 Promise 链。

检查：

1. 所有 `setInterval` 是否有对应 `clearInterval`。
2. `server.close()` 是否等待回调。
3. 连接是否 `destroy()`。
4. Worker 是否收到 `terminate()`。
5. 是否有 `unref()` 的必要。

## 十六、MCP 连接失败

检查顺序：

1. `command` 是否存在。
2. `args` 是否正确。
3. `cwd` 是否是 Server 期望的目录。
4. `env` 是否继承或补齐。
5. Server 是否把日志写到 stdout，破坏 JSON-RPC。
6. 协议版本是否兼容。
7. 远程 URL 是否需要认证。

stdio Server 的 stdout 必须是协议消息，日志应写 stderr。可以用 `onStderr` 观察 Server 诊断。

## 十七、扩展没有加载

检查：

1. 路径是否正确。
2. 是否默认导出函数。
3. 是否有语法错误。
4. 是否被 project trust 挡住。
5. 是否与已有命令或工具重名。
6. 是否在错误的模式下依赖 UI。
7. 修改后是否 `/reload`。

扩展错误不应被静默吞掉。加载失败时，先看 stderr 和启动日志。

## 十八、调试工具与命令

```bash
node --version
npm --version
pi --help
pi auth check
pi --print "hello"
pi --mode json "hello"
pi --mode rpc --no-session
```

仓库开发：

```bash
npm run check
./test.sh
```

纯文档改动不需要 `npm run check`。不要主动运行完整 `npm test`，它包含 e2e 测试并可能访问真实端点。

## 练习

### 练习一：定位 stdout 污染

写一个扩展，在 `session_start` 里执行 `console.log("loaded")`。用 RPC 模式连接，观察客户端解析错误，再把日志改到 stderr。

### 练习二：观察 settle

用 `--mode json` 运行一次会触发重试或 compaction 的会话，记录 `agent_end` 和 `agent_settled` 之间的事件。

### 练习三：复现子进程泄漏

启动一个忽略 SIGTERM 的子进程，分别测试 `child.kill()` 和进程组 kill，确认清理行为。

## 自测

1. 为什么 `agent_end` 不是最终空闲信号？
2. RPC 的 stdout 为什么不能写普通日志？
3. Session 分支不对时先检查什么？
4. SSE 线上卡住通常有哪些代理原因？
5. `AbortSignal` 在哪几层可能丢失？
6. 为什么扩展 gate 不能替代沙箱？

7. 为什么“重启试试”不算排查方法？
8. 为什么要把安全问题和普通 bug 分开处理？


### 参考答案

::: details 第 1 题 · `agent_end` 与真正空闲
`agent_end` 只表示一次低层 Agent run 结束，不代表 Pi 会话已经没有工作。此后仍可能发生自动重试、overflow / threshold compaction、队列中的 steering 与 follow-up、branch summary、扩展注入的消息，其中任何一项都可能再触发一次 `agent_start`。

因此客户端要等 `agent_settled`（中间还有 `agent_before_settle`）。如果看到 `agent_end` 就关闭 SSE 或销毁 Session，后面的事件会全部丢失；正确做法是把 `agent_end` 当成“这一轮跑完了”，把 `agent_settled` 当成“可以收工了”。
:::

::: details 第 2 题 · RPC stdout 是纯协议通道
RPC 模式下 stdout 只允许承载 JSONL 协议记录，客户端按行读取并逐条 `JSON.parse`。任何 `console.log("debug")` 都会在协议流里插入一行非 JSON 文本，导致解析报 “Unexpected token”、response 与 event 错位，甚至偶发失败。

诊断信息应写到 stderr，这条通道不参与协议。排查时把 stdout 原样落盘、逐行解析，找到第一条不合法行再回溯来源，重点检查扩展、工具和依赖是否直接 `console.log`。
:::

::: details 第 3 题 · 先打印 leaf 与 branch
Session 是追加式树，当前 `leafId` 决定 active branch，恢复后看到的是 leaf 的回溯路径而不是全部 entry。所以恢复异常时先用 `sessionManager.getLeafId()`、`getBranch()`、`getEntries()` 把三者打出来，再谈模型或上下文的问题。

同时要接受几个正常现象：`branch()` 只移动 leaf、不删除历史，旧 entry 留在文件里是对的；`resetLeaf()` 回到第一条消息之前；`createBranchedSession()` 只复制指定路径。先排除这些误解，剩下的才是真 bug。
:::

::: details 第 4 题 · SSE 被代理卡住的常见原因
线上卡住而本地正常，通常是中间层在作怪：反向代理缓冲响应、代理压缩 `text/event-stream`、代理 idle timeout 短于心跳间隔、响应头缺 `no-cache`、CDN 不支持长连接。

对应的处理是让响应头明确表达“不要缓冲、不要压缩”，例如 `Cache-Control: no-cache, no-transform` 与 `X-Accel-Buffering: no`，同时定期发送注释心跳、不设置 `Content-Length`、不在事件之间长时间阻塞，并核对代理的超时配置。
:::

::: details 第 5 题 · `AbortSignal` 的传递链
取消要生效，`signal` 必须从 Agent 一路传到最底层：`tool execute(signal)` → `client.callTool({ signal })` / `fs.readFile({ signal })` / `fetch({ signal })`，子进程则要显式 `child.kill()`。

任何一层丢掉 `signal`，取消都会失效，表现为“用户已取消，工具还在跑、子进程还在写文件”。排查时依次确认 `execute()` 是否接收 `signal`、有没有继续往下传、catch 里是否吞掉 `AbortError`、abort 之后是否还在写结果。
:::

::: details 第 6 题 · gate 是策略，不是隔离
扩展里的权限 gate 只是应用层的“是否允许这次 tool call”判断，它运行在 Pi 进程内，只能在调用前决定“这次是否放行”；一旦代码开始执行，gate 并不提供文件系统、网络或子进程层面的隔离。工具或扩展本身有的访问能力，不会因为经过 gate 而变小。

真正的隔离要靠进程与操作系统的边界（独立子进程、受限用户、容器等）。所以 gate 用来做产品策略和误操作防护，不能当成安全沙箱；两者混为一谈，会让“已经 gate 过”变成虚假的安全感。
:::


::: details 第 7 题 · 重启 destroys 证据

重启会清空内存状态、未落盘日志和正在运行的进程，恰好抹掉定位问题所需的现场。

先复现、抓事件与文件、确认层与假设，再决定是否重启；需要重启验证时也要先保存证据。

:::

::: details 第 8 题 · 修复优先级与验证方式不同

普通 bug 可复现后改代码、加测试和回归；安全问题涉及权限、信任边界和泄露面，即使功能“正常”也要当作缺陷处理。

例如扩展 gate 能挡住一次调用，但不能替代沙箱；MCP Server 的配置就是权限声明。把二者混谈会低估风险。

:::

## 下一章

下一章给出一张源码阅读地图，按“一次请求的调用链”而不是按目录顺序阅读 Pi。
