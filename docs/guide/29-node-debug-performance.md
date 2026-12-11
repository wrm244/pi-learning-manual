---
title: "第 29 章 调试与性能分析"
description: "掌握排查 Node 程序的基本工具：日志、断点、异常追踪、事件循环诊断、CPU 分析和 Pi 自带的 debug/timing 入口。目标不是记住全部参数，而是知道问题属于哪一类。"
---

# 第 29 章 调试与性能分析

## 本章目标

掌握排查 Node 程序的基本工具：日志、断点、异常追踪、事件循环诊断、CPU 分析和 Pi 自带的 debug/timing 入口。目标不是记住全部参数，而是知道问题属于哪一类。

## 前置知识

- 会读 Node 的错误栈和错误码。
- 理解事件循环、流、子进程和 Promise。
- 能在终端设置环境变量并运行命令。

## 关键术语

| 术语 | 含义 |
|---|---|
| 复现 | 用固定步骤和输入让问题稳定出现 |
| 最小案例 | 去掉无关模块后仍能展示问题的程序 |
| 断点 | 让调试器在指定代码位置暂停 |
| 事件循环延迟 | 计划中的回调比预期晚执行的时间 |
| CPU profile | 记录函数调用和耗时分布的采样文件 |
| 结构化日志 | 字段稳定的机器可读日志，例如每行 JSON |

### 调试像查水管：从症状往回找

症状（响应慢 / 没输出 / 进程不退） → 先缩小范围：哪一层？同步代码？Provider？工具？Session？UI？ → 加带上下文的日志：给每轮请求和工具调用一个 id → 断点或 `--inspect`：看调用栈和变量 → profile / 事件循环延迟：确认是 CPU、等待还是内存问题。

最忌讳的是同时改三个模块：那样即使问题消失，也不知道是哪个改动起作用。每次只改一处、只验证一个假设，才是可复现的调试。

日志要保持机器可解析：带时间戳、级别、请求 id，敏感信息（密钥、完整 Prompt）不要直接打印。

## 先缩小问题

遇到问题时先分类：

- 启动失败：参数、环境变量、模块路径、依赖、权限。
- 请求失败：网络、认证、超时、状态码、协议帧。
- 逻辑错误：数据结构、状态时序、错误被吞掉。
- 卡住：等待未完成的 Promise、子进程、流或锁。
- 进程不退出：定时器、监听器、服务器、子进程未关闭。
- 性能差：重复工作、同步 I/O、巨大字符串、CPU 热点。

先复现最小案例，再打开更多日志。直接在大项目里猜通常更慢。

一个稳定的排查顺序是：

```mermaid
flowchart TD
    Repro["稳定复现"] --> Classify["分类：启动 / 请求 / 逻辑 / 卡住 / 退出 / 性能"]
    Classify --> Observe["观察最小信号<br/>错误栈、状态码、事件顺序"]
    Observe --> Hypothesis["提出一个可证伪假设"]
    Hypothesis --> Experiment["只改一个变量验证"]
    Experiment -->|假设成立| Fix["修复并补测试"]
    Experiment -->|假设不成立| Observe
```

“打印更多日志”不是排查本身。日志应该回答一个具体问题，例如“请求体读到了吗”“工具结果回填了吗”“定时器还在吗”。没有问题的日志只会增加噪声。

## `console` 与 stderr

```js
console.log("普通输出");
console.error("诊断信息");
```

对于 RPC 或 JSON 模式，stdout 可能是协议数据，诊断必须写 stderr：

```js
process.stderr.write("debug: loading session\n");
```

Pi 的 RPC 文档明确规定 stdout 只用于协议记录，stderr 用于诊断。违反这一点会破坏客户端解析。

## 带上下文的日志

```js
function log(event, fields) {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(),
    event,
    ...fields,
  }));
}

log("tool_start", { name: "read", callId: "call-1" });
```

结构化日志更容易筛选。不要记录密钥、完整认证头或敏感文件内容。

## 捕获未处理异常

```js
process.on("uncaughtException", (error) => {
  console.error("uncaughtException", error);
  process.exitCode = 1;
});

process.on("unhandledRejection", (reason) => {
  console.error("unhandledRejection", reason);
  process.exitCode = 1;
});
```

这两个钩子用于最后诊断和清理，不应作为正常业务错误处理。捕获后进程状态可能已经不可靠。

Pi 的交互模式会为未捕获异常安装最后处理逻辑，恢复终端状态并尽可能写入崩溃日志。阅读：

```text
packages/coding-agent/src/modes/interactive/interactive-mode.ts
packages/coding-agent/src/core/crash-log.ts
```

## `node --inspect`

```bash
node --inspect main.mjs
```

默认监听 `127.0.0.1:9229`。在 Chrome 打开 `chrome://inspect` 可以连接：

- 设置断点。
- 单步执行。
- 查看调用栈和变量。
- 观察异步调用链。

启动时暂停：

```bash
node --inspect-brk main.mjs
```

让容器外访问时使用：

```bash
node --inspect=0.0.0.0:9229 main.mjs
```

这会扩大攻击面，只应在受控网络使用。

## `--trace-uncaught`

```bash
node --trace-uncaught main.mjs
```

未捕获异常时输出更完整的创建和执行信息。异步代码中错误可能在远离抛出位置的地方出现，这个选项有帮助。

## `--trace-warnings`

```bash
node --trace-warnings main.mjs
```

显示警告产生的位置。依赖或 API 弃用警告经常只有加上它才能定位。

## `NODE_OPTIONS`

```bash
NODE_OPTIONS="--trace-warnings" node main.mjs
```

它会把选项传给 Node。不要在生产环境无条件继承任意 `NODE_OPTIONS`，它可能改变调试、安全或实验行为。

## CPU 性能分析

使用内置 profiler：

```bash
node --cpu-prof main.mjs
```

结束后生成 `.cpuprofile` 文件，可以在 Chrome DevTools 的 Performance 面板打开。重点看：

- 哪个函数占用最多自身时间。
- 是否存在大量重复编译或 JSON 解析。
- 是否有长同步任务阻塞事件循环。

也可以用：

```bash
node --prof main.mjs
node --prof-process isolate-*.log
```

先找热点，不要凭感觉优化。

## 事件循环延迟

定期测量定时器延迟：

```js
let last = performance.now();

setInterval(() => {
  const now = performance.now();
  const delay = now - last;
  last = now;
  if (delay > 100) {
    console.error(`event loop delay: ${delay.toFixed(1)}ms`);
  }
}, 50);
```

同步大计算、巨大 JSON、阻塞文件写入和大量微任务都可能造成延迟。

## 内存排查

```bash
node --inspect main.mjs
```

在 DevTools 的 Memory 面板：

- 拍堆快照，比较对象数量。
- 观察是否有无限增长的数组、Map、缓存。
- 检查事件监听器是否累积。
- 检查闭包是否意外保留大对象。

常见泄漏：

- 全局数组只增不减。
- 定时器未清理。
- EventEmitter 监听器未移除。
- Session 或工具结果未释放。
- 长连接断开后仍保留回调。

## 卡住问题

检查是否存在：

```js
await new Promise(() => {}); // 永不完成
```

```js
server.listen(3000); // 有意保持进程存活
```

```js
setInterval(() => {}, 1000); // 未清理
```

```js
child.stdin.write(data); // 未 end，子进程一直等待
```

读取跨进程协议时，如果等待某个事件但该事件永远不会发出，客户端就会卡住。需要超时和取消。

## Pi 的调试入口

交互模式中有：

```text
/debug
```

它会将渲染终端行和当前 Session 消息写入 agent 目录的 `pi-debug.log`。路径由 `getDebugLogPath()` 生成：

```ts
return join(getAgentDir(), `${APP_NAME}-debug.log`);
```

注意：命令行参数和实际构建可能改变应用名，具体路径以当前安装为准。

启动耗时可以通过 `packages/coding-agent/src/core/timings.ts` 观察。`main.ts` 和 `sdk.ts` 调用 `time()` 记录资源加载等阶段，最后用 `printTimings()` 输出。

## 测试作为调试工具

最小复现写成测试，比反复手工输入更可靠：

```js
import test from "node:test";
import assert from "node:assert/strict";

test("parses a tool result", () => {
  const result = { type: "toolResult", isError: false };
  assert.equal(result.isError, false);
});
```

运行单个测试文件：

```bash
node --test test/example.test.ts
```

仓库的完整测试规则见 `AGENTS.md`。本手册不要求你运行 `npm test`；需要真实测试时按项目规则执行。

## 调试 Agent 问题时按层排查

从下往上：

1. Provider 是否返回了流？
2. 流事件是否解析成 assistant message？
3. Agent Loop 是否收到 tool call？
4. 工具参数是否通过校验？
5. 工具结果是否以 tool result 回填？
6. Session 是否写入正确 entry？
7. UI/RPC 是否收到事件？
8. `agent_settled` 是否出现？

定位到第一层异常，再看上一层。不要一上来修改 UI 或系统提示。

### 性能问题先分清三种

| 症状 | 可能原因 | 合适工具 |
|---|---|---|
| CPU 一直 100% | 死循环、大正则回溯、JSON 解析热点 | `--cpu-prof` / `node --prof` |
| CPU 不高但请求很慢 | 事件循环被阻塞、下游 I/O 慢 | `monitorEventLoopDelay`、埋点计时 |
| 越来越慢最后 OOM | 监听器未移除、数组无限增长、共享 Buffer 引用 | 堆快照对比 |
| 进程不退出 | 定时器 / socket / 子进程还开着 | 活动句柄检查、日志排查 |

先测量再优化：把“感觉慢”变成“第 N 轮工具调用耗时 800ms”，修复才有目标。

## 自测

1. 为什么 RPC 模式下诊断日志不能写 stdout？
2. `--inspect` 与 `--trace-uncaught` 分别解决什么问题？
3. 事件循环延迟突然升高可能是什么原因？
4. 进程不退出时应检查哪些资源？
5. 调试 Agent 时为什么应该按层定位，而不是同时修改多个模块？
6. 为什么 CPU profile 看起来“空闲”，程序却依然很慢？
7. 命令行参数与 `NODE_OPTIONS` 冲突时，怎么确认实际生效的设置？


### 参考答案

::: details 第 1 题 · 为什么诊断不能写 stdout
RPC 或 JSON 模式下 stdout 是协议数据通道，客户端按行、按帧解析。往 stdout 打诊断会插入非协议文本，破坏解析，甚至让后续消息全部错位。

诊断应写 stderr，用 `console.error` 或 `process.stderr.write`。Pi 的 RPC 文档明确规定 stdout 只用于协议记录；日志本身也要避免记录密钥和完整认证头。
:::

::: details 第 2 题 · `--inspect` 与 `--trace-uncaught`
`node --inspect` 打开调试器（默认 `127.0.0.1:9229`），可以设断点、单步、查看调用栈和变量、观察异步调用链；`--inspect-brk` 会在启动时暂停，适合从入口开始跟。

`--trace-uncaught` 不做交互调试，只在未捕获异常时输出更完整的创建和执行信息，帮助定位异步代码中远离抛出位置的错误。一个是主动排查，一个是崩溃现场取证。
:::

::: details 第 3 题 · 事件循环延迟升高
通常说明有长同步任务占住主线程，计划中的回调被推迟。常见来源：同步大计算、巨大 JSON 的解析或序列化、阻塞式文件写入、大量微任务，以及未清理的定时器和监听器。

用 `setInterval` 里测 `performance.now()` 的差值，超过 100ms 打日志；再配合 `node --cpu-prof` 找热点。先定位是哪类任务，再决定拆分、异步化或删减。
:::

::: details 第 4 题 · 进程不退出的检查项
按保活源逐个排查：未 `clearInterval` 的定时器、未移除的 EventEmitter 监听器、未关闭的服务器和长连接（SSE、WebSocket 要主动关闭）、未 `end`/`kill` 的子进程、永远不完成的 Promise 或流。

本章列出的典型写法就是检查清单：`await new Promise(() => {})`、`server.listen(3000)`、`setInterval(() => {}, 1000)`、`child.stdin.write(data)` 后不 `end`。
:::

::: details 第 5 题 · 为什么按层定位
Agent 是一条链：Provider 流 → 流解析成 assistant message → Agent Loop 收到 tool call → 参数校验 → 工具结果回填 → Session entry → UI/RPC 事件 → `agent_settled`。

同时改多个模块会混淆因果，无法判断哪次改动起了作用，还可能把一层的问题掩盖成另一层的异常。正确做法是从下往上找到第一层异常，一次只改一个变量验证假设，修复后补测试。
:::

::: details 第 6 题 · profile 只看见 JS 执行

CPU profile 记录的是 JS 函数在 CPU 上运行的时间；它看不到等待网络响应、等待锁、子进程执行或事件循环被阻塞的空隙。因此 profile 上大片“空闲”时，程序可能正卡在下游 Provider 或 I/O。

这时改用事件循环延迟（`perf_hooks.monitorEventLoopDelay`）和分阶段计时日志，定位“时间花在等谁”上。

:::

::: details 第 7 题 · 优先级与实测

命令行显式参数优先级高于 `NODE_OPTIONS`；同一参数出现多次时，通常最后一次生效。环境变量里的值也会被 shell 改写，光看配置文件不可靠。

实际排查时打印 `process.execArgv` 和相关配置，必要时用 `node --help` 对照含义；不确定就写个最小脚本，把生效值打印出来看，而不是靠猜。

:::
## 练习

1. 写一个会抛出 `TypeError` 的小脚本，完整读出错误名称、消息和调用栈。
2. 用 `node --inspect-brk` 在一个函数入口暂停，逐步执行到返回值。
3. 制造一个未处理的 Promise rejection，分别观察没有监听器和有监听器时的行为。
4. 用一个同步死循环观察事件循环延迟，再改成异步任务。
5. 按“Provider → 流解析 → Agent Loop → 工具 → Session → UI”的顺序，为一次 Agent 失败写排查清单。

## 在 Pi 中继续观察

阅读 `packages/coding-agent/src/core/timings.ts` 和 `packages/coding-agent/docs/usage.md` 中 `/debug` 的说明。尝试在一次本地启动中记录各阶段耗时，再判断慢在资源加载、模型请求还是工具执行。

下一章：[第 30 章 npm、package.json 与 workspaces](30-npm-workspaces.md)。
