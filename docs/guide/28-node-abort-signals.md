# 第 28 章 AbortSignal 与资源释放

## 本章目标

理解 `AbortController`、`AbortSignal`、超时、取消传播和清理顺序。Agent 运行可能持续很久，用户必须能够中止，服务也必须能在关闭时停止后台工作。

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

## 自测

1. AbortController 与 AbortSignal 的职责分别是什么？
2. 接受 `signal` 的函数为什么必须继续向下传递？
3. 取消会回滚已经执行的外部副作用吗？
4. 为什么 `finally` 中要移除 SIGINT 监听器？
5. 长期 Signal 上的监听器如何避免泄漏？

## 在 Pi 中继续观察

阅读：

- `packages/coding-agent/src/main.ts` 中的 `runAuthLoginCommand()`。
- `packages/coding-agent/src/core/agent-session.ts` 的 `abort()` 和 `dispose()`。
- `packages/coding-agent/src/core/tools/bash.ts` 对取消和超时的处理。

下一章：[第 29 章 调试与性能分析](29-node-debug-performance.md)。
