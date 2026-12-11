---
title: "第 28 章 AbortSignal 与资源释放"
description: "理解 `AbortController`、`AbortSignal`、超时、取消传播和清理顺序。Agent 运行可能持续很久，用户必须能够中止，服务也必须能在关闭时停止后台工作。"
---

# 第 28 章 AbortSignal 与资源释放

## 本章目标

理解 `AbortController`、`AbortSignal`、超时、取消传播和清理顺序。Agent 运行可能持续很久，用户必须能够中止，服务也必须能在关闭时停止后台工作。

## 前置知识

- 会使用 Promise 和 `async/await`。
- 知道事件监听器需要移除。
- 理解子进程、文件读取和网络请求都可能长时间运行。

## 关键术语

| 术语 | 含义 |
|---|---|
| 取消 | 请求正在运行的操作尽早停止，并报告取消原因 |
| `AbortController` | 主动发出取消的一方 |
| `AbortSignal` | 接收并观察取消状态的对象 |
| 传播 | 把同一个 Signal 继续传给下游 API |
| 超时 | 到达时间上限后触发取消 |
| 清理 | 移除监听器、关闭句柄、终止子进程等收尾动作 |

### 把 AbortController 想成一只广播开关

`AbortController` 是你手里的**开关**，`controller.signal` 是接到各个任务上的**广播通知线**。你按一下 `abort()`，所有拿着这根线的任务都会收到通知。

| 对象 | 职责 | 类比 |
|---|---|---|
| `AbortController` | 发起取消，持有 signal | 开关本体 |
| `AbortSignal` | 被传递、可监听的状态 | 广播线 + 当前是否已断开 |
| `signal.reason` | 取消原因 | 通知里写的“为什么停” |
| `addEventListener("abort", ...)` | 收通知后做的事 | 听到广播后关掉自己的设备 |

取消是**协作式**的：任务必须自己检查信号并停止。它不会回滚已经写出去的文件、已经发出的请求或已经花掉的费用。

## AbortController 与 AbortSignal

```js
const controller = new AbortController();
const signal = controller.signal;

signal.addEventListener("abort", () => {
  console.log("aborted", signal.reason);
});

controller.abort(new Error("用户取消"));
```

- `AbortController` 负责发出取消。
- `AbortSignal` 负责传递取消状态。
- `signal.aborted` 表示是否已经取消。
- `signal.reason` 保存取消原因。

`abort()` 默认 reason 是 `DOMException`，也可以传入自定义原因，通常使用 `Error`。

用一张图区分“发出取消”和“观察取消”：

```mermaid
flowchart LR
    User["用户 / 超时 / 服务关闭"] --> Controller["AbortController"]
    Controller -->|"abort(reason)"| Signal["AbortSignal"]
    Signal --> Fetch["fetch"]
    Signal --> FS["readFile"]
    Signal --> Child["子进程"]
    Signal --> Agent["Agent run"]
    Fetch --> Stop["各自停止并清理"]
    FS --> Stop
    Child --> Stop
    Agent --> Stop
```

Controller 只有一个，Signal 可以传给多个下游。真正停止工作的不是 `abort()` 这一行，而是每个下游 API 都检查并响应同一个 Signal。

## 传递给支持 Signal 的 API

```js
const response = await fetch("http://localhost:3000/slow", {
  signal: controller.signal,
});
```

```js
import { readFile } from "node:fs/promises";

await readFile("huge.txt", {
  encoding: "utf8",
  signal: controller.signal,
});
```

并非所有 Node API 都支持 `signal`。使用前查目标版本的文档和类型定义。

## 自己实现可取消的异步函数

实现要点：

```js
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }

    const finish = (callback, value) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      callback(value);
    };

    const timer = setTimeout(() => finish(resolve), ms);
    const onAbort = () => finish(reject, signal.reason);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
```

关键点：

- 已经取消时立即拒绝。
- 取消时清除定时器。
- 结束时移除监听器。
- 只完成一次。

## 超时 Signal

```js
const signal = AbortSignal.timeout(5000);
```

超时后自动 abort。Pi 在认证和模型目录请求中使用类似方式限制等待时间，例如：

```ts
const signal = AbortSignal.timeout(15_000);
```

超时前能够完成，Signal 保持未触发。超时后，底层 API 抛出或返回 aborted 错误。

## 组合多个 Signal

```js
const userController = new AbortController();
const signal = AbortSignal.any([
  userController.signal,
  AbortSignal.timeout(10_000),
]);
```

任意一个触发，组合 Signal 就 abort。Node 版本支持情况以本地文档为准；不支持时可以手动桥接多个监听器。

## 信号传播

高层函数应把同一个 Signal 继续传给底层：

```js
async function loadSession(path, signal) {
  const text = await readFile(path, {
    encoding: "utf8",
    signal,
  });
  return JSON.parse(text);
}
```

如果函数接受 `signal` 却不传下去，调用方会误以为可以取消。取消必须是端到端的。

```mermaid
flowchart LR
    UI["用户取消"] --> Session["AgentSession.abort()"]
    Session --> Tool["execute(..., signal)"]
    Tool --> IO["fetch / fs / child process"]
    IO --> Stop["底层操作停止"]
    Missing["任一层丢失 signal"] -.->|取消失效| IO
```

对于长时间计算，要在安全点主动检查：

```js
for (const item of items) {
  if (signal?.aborted) {
    throw signal.reason;
  }
  await process(item);
}
```

## 取消不是回滚

`abort()` 表示“停止继续工作”，不会自动撤销已经发生的事：

- 文件可能已经写入一半。
- 工具可能已经执行了外部命令。
- 模型请求可能已经计费。
- 数据库可能已经提交。

需要一致性时，必须设计幂等、事务、补偿或明确的状态机。Durable 等持久化运行时正是在处理这类问题。

## SIGINT 与用户取消

Pi 的登录流程用 SIGINT 触发 AbortController：

```ts
const controller = new AbortController();
const interrupt = () => controller.abort();
process.on("SIGINT", interrupt);

try {
  return await runAuthLogin(args, {
    signal: controller.signal,
  });
} finally {
  process.off("SIGINT", interrupt);
}
```

要点：

- 事件监听器在 `finally` 移除。
- 取消信号传给下游。
- 不直接 `process.exit()`，让清理有机会执行。

## 关闭服务时的顺序

典型顺序：

1. 停止接收新请求。
2. 发出 abort，停止长时间运行的任务。
3. 等待任务结束或超时。
4. 关闭数据库、文件和子进程。
5. 设置退出码并退出。

```js
const controller = new AbortController();

async function shutdown() {
  server.close();
  controller.abort();
  await Promise.race([
    waitForActiveJobs(),
    delay(5000),
  ]);
  await database.close();
}
```

如果系统没有明确的“所有任务结束”Promise，关闭逻辑很容易漏掉后台任务。

## `AbortSignal` 与事件监听器泄漏

如果每次请求都向一个长期 Signal 添加监听器，却不移除，监听器会不断累积：

```js
signal.addEventListener("abort", handler, { once: true });
// 任务正常完成后也应 removeEventListener
```

`once: true` 只保证触发一次后自动移除，不保证任务正常完成时移除。长期服务要同时处理成功、失败和取消三条路径。

## 实验：可取消读取

```js
import { readFile } from "node:fs/promises";

const controller = new AbortController();
setTimeout(() => controller.abort(new Error("超时")), 10);

try {
  const text = await readFile("/tmp/very-large-file", {
    encoding: "utf8",
    signal: controller.signal,
  });
  console.log(text.length);
} catch (error) {
  console.log("failed:", error.message);
}
```

文件足够小时可能在取消前完成。用一个很大的临时文件观察取消行为。

### 取消传播的四个检查点

写可取消的异步函数时，逐个确认：

1. **HTTP**：`fetch(url, { signal })`、`provider.stream(messages, { signal })`。
2. **文件 / 流**：`readFile(path, { signal })`、流的 `pipeline(..., { signal })`。
3. **子进程**：`spawn(cmd, args, { signal })`，或收到 abort 后 `child.kill()`。
4. **自写代码**：在循环和 await 前后调用 `signal.throwIfAborted()`，并注册 `abort` 监听清理资源。

最后在 `finally` 里 `removeEventListener`：长期存活的 signal 上挂着一次性监听器，是事件监听器泄漏的常见来源。

## 自测

1. AbortController 与 AbortSignal 的职责分别是什么？
2. 接受 `signal` 的函数为什么必须继续向下传递？
3. 取消会回滚已经执行的外部副作用吗？
4. 为什么 `finally` 中要移除 SIGINT 监听器？
5. 长期 Signal 上的监听器如何避免泄漏？
6. `AbortSignal.timeout(ms)` 比手写 `setTimeout(() => controller.abort(), ms)` 好在哪？
7. 为什么函数开头仍要检查 `signal.aborted`，而不能只注册 `abort` 监听器？


### 参考答案

::: details 第 1 题 · Controller 与 Signal 的分工
`AbortController` 是发出取消的一方，调用 `abort(reason)`；`AbortSignal` 是它暴露的只读观察对象，携带 `aborted` 和 `reason`，可以传给多个下游。

Controller 只有一个，Signal 可以分发给 `fetch`、`readFile`、子进程和 Agent run。真正让工作停止的不是 `abort()` 这一行，而是每个下游都检查并响应同一个 Signal。
:::

::: details 第 2 题 · 取消必须端到端
如果函数接受 `signal` 却不传给底层的 `readFile`、`fetch` 或子进程，调用方会误以为可以取消，实际底层仍在运行、句柄没有释放，取消就停在中间层失效。

所以 `loadSession(path, signal)` 这类包装函数要把 `signal` 原样传进 `readFile`；长时间计算要在安全点检查 `signal?.aborted` 并抛出 `signal.reason`。任何一层丢失 Signal，整条链都不可取消。
:::

::: details 第 3 题 · 取消不等于回滚
不会。`abort()` 的含义是“停止继续工作”，它不撤销已经发生的事：文件可能写了一半，外部命令可能已经执行，模型请求可能已经计费，数据库可能已经提交。

需要一致性时必须另行设计幂等、事务、补偿或明确的状态机，不能假设取消会自动恢复原状。
:::

::: details 第 4 题 · 移除 SIGINT 监听器
登录流程用 `process.on("SIGINT", interrupt)` 把 Ctrl+C 映射为 `controller.abort()`。不移除的话，每次登录都新增一个监听器，长期运行的进程里会不断累积；已结束的流程也可能被后续无关的 SIGINT 再次触发。

放进 `finally` 能保证成功、失败、取消三条路径都执行移除；同时不直接 `process.exit()`，让清理有机会跑完。
:::

::: details 第 5 题 · 长期 Signal 的监听器泄漏
`{ once: true }` 只保证触发后自动移除，不保证任务正常完成时移除。因此每次请求都往长期 Signal 上加监听器、却只在 abort 时清理，监听器会随请求数增长。

要同时处理成功、失败和取消三条路径：把 `removeEventListener` 放在 `finally`，或让监听器挂在请求自己的短生命周期 Controller 上，而不是共享的长期 Signal。
:::

::: details 第 6 题 · 少写样板，还自带清理

`AbortSignal.timeout(ms)` 返回一个超时后自动 abort 的 signal，内部定时器会被正确清理，还可以用 `AbortSignal.any([outer, timeout])` 与用户取消组合。

手写 `setTimeout` 要记得 `clearTimeout`，否则任务提前完成时定时器仍挂在事件循环里；取消原因（reason）也需要自己设置。

:::

::: details 第 7 题 · 事件不会补发

`addEventListener("abort", ...)` 只在**注册之后**发生的 abort 会触发。如果信号在你注册监听器之前就已经 abort，事件永远不会来，任务会傻等。

所以先 `if (signal.aborted) throw signal.reason`，再注册监听；Node 里更简洁的写法是 `signal.throwIfAborted()`。这也是取消语义里“先查状态，再订阅变化”的通用规则。

:::
## 练习

1. 实现 `delay(ms, signal)`，分别在开始前、等待中取消，确认 Promise 的 rejection reason。
2. 用 `AbortSignal.timeout(50)` 包住一个 500 毫秒的延迟，观察超时错误。
3. 把同一个 Signal 传给 `fetch` 和文件读取，取消后分别观察两个操作的错误。
4. 让一个函数在 `finally` 中移除 `abort` 监听器，验证成功和失败路径都执行清理。
5. 阅读 `AgentSession.abort()`，列出它停止的每一类后台工作。

## 在 Pi 中继续观察

阅读：

- `packages/coding-agent/src/main.ts` 中的 `runAuthLoginCommand()`。
- `packages/coding-agent/src/core/agent-session.ts` 的 `abort()` 和 `dispose()`。
- `packages/coding-agent/src/core/tools/bash.ts` 对取消和超时的处理。

下一章：[第 29 章 调试与性能分析](29-node-debug-performance.md)。
