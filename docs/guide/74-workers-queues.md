---
title: "第 74 章 Worker、队列与进程隔离"
description: "Node 的异步 I/O 很适合处理网络和文件等待，但它不会自动把 CPU 密集计算分到其他核上。Agent 应用还会遇到另一类问题：多个会话同时运行，怎样限制并发、怎样取消、怎样在任务崩溃后恢复区分普通异步、…"
---

# 第 74 章 Worker、队列与进程隔离

## 本章目标

Node 的异步 I/O 很适合处理网络和文件等待，但它不会自动把 CPU 密集计算分到其他核上。Agent 应用还会遇到另一类问题：多个会话同时运行，怎样限制并发、怎样取消、怎样在任务崩溃后恢复。

读完后你应当能：

- 区分普通异步、`worker_threads` 和 `child_process`。
- 启动 Worker，在主线程与 Worker 之间传递消息。
- 用请求 ID 关联请求和响应，而不是依赖到达顺序。
- 写一个有并发上限的队列，理解背压。
- 处理 Worker 错误、退出、取消和资源泄漏。
- 理解 p2 为什么按 session 启动 Worker，以及它仍然不是安全沙箱。

## 前置知识

先读第 15、16、20、26、28 章。本章默认你理解 Promise、事件监听、`AbortSignal` 和进程的基本概念。

## 三种“并发”不要混为一谈

```mermaid
flowchart TD
    Work["有一段工作"]
    Work --> Kind{"瓶颈是什么?"}
    Kind -->|"等待网络/磁盘"| Async["Promise + async I/O<br/>一个线程可同时等待很多"]
    Kind -->|"CPU 计算<br/>但希望共享内存"| Worker["worker_threads<br/>同进程、不同线程"]
    Kind -->|"独立进程/外部程序<br/>崩溃隔离"| Child["child_process<br/>独立地址空间"]
    Async --> A["适合 HTTP、文件、数据库"]
    Worker --> B["适合压缩、解析、图像处理"]
    Child --> C["适合运行 git、shell、服务进程"]
```

### 普通异步不是并行计算

下面两个 Promise 可以重叠等待，却不会让一个阻塞的 CPU 循环自动变快：

```js
await Promise.all([readFile("a.txt"), readFile("b.txt")]);
```

这适合 I/O，因为 Node 可以等待两个文件操作。若函数执行的是：

```js
function countPrimes(limit) {
  let count = 0;
  for (let n = 2; n < limit; n += 1) {
    let prime = true;
    for (let d = 2; d * d <= n; d += 1) {
      if (n % d === 0) {
        prime = false;
        break;
      }
    }
    if (prime) count += 1;
  }
  return count;
}
```

它占满 JavaScript 线程时，HTTP 回调、定时器和事件处理都要排队。此时才考虑 Worker。

### Worker 不是安全沙箱

`worker_threads` 与主线程在同一个操作系统进程中。默认情况下，Worker 仍然可以：

- 读取环境变量。
- 访问文件系统，除非由 Node 权限模型或操作系统限制。
- 发起网络连接。
- 加载依赖。

Worker 提供的是执行线程和消息边界，不是安全边界。需要强隔离时，使用独立进程、容器、虚拟机或操作系统级沙箱。

## 最小 Worker

创建两个文件。`worker.mjs`：

```js
import { parentPort, workerData } from "node:worker_threads";

function fib(n) {
  return n < 2 ? n : fib(n - 1) + fib(n - 2);
}

const result = fib(workerData.n);
parentPort.postMessage({ result });
```

`main.mjs`：

```js
import { Worker } from "node:worker_threads";

const worker = new Worker(new URL("./worker.mjs", import.meta.url), {
  workerData: { n: 35 },
});

worker.once("message", (message) => {
  console.log("result", message.result);
});

worker.once("error", (error) => {
  console.error("worker failed", error);
});

worker.once("exit", (code) => {
  console.log("worker exited", code);
});
```

运行：

```bash
node main.mjs
```

`new URL("./worker.mjs", import.meta.url)` 在 ESM 中按当前模块位置解析路径，比依赖 `process.cwd()` 稳定。

执行过程：

```mermaid
sequenceDiagram
    participant Main as 主线程
    participant W as Worker 线程
    participant FS as 文件系统
    Main->>W: new Worker(workerData)
    W->>FS: 加载 worker.mjs
    W->>W: 执行 fib(35)
    W-->>Main: postMessage({ result })
    W-->>Main: exit code 0
```

Worker 的事件至少要理解四个：

| 事件/方法 | 含义 |
|---|---|
| `online` | 线程已经启动，但业务代码未必完成 |
| `message` | Worker 发来一条结构化克隆后的值 |
| `error` | Worker 有未捕获异常，通常随后退出 |
| `exit` | Worker 结束，`code` 为退出码 |
| `terminate()` | 请求强制结束，返回 Promise |

## 消息传递与 structured clone

`postMessage()` 使用 structured clone，而不是 JSON 序列化。可以复制：

- 普通对象和数组。
- `Map`、`Set`、`Date`。
- `ArrayBuffer` 和 TypedArray。
- `Error`。

不能复制：

- 函数。
- Promise。
- DOM 节点（Node 中也没有 DOM）。
- 打开的 socket、文件句柄。
- 带有不可复制内部状态的类实例。

类实例复制后通常失去原型：

```js
class Job {
  constructor(id) {
    this.id = id;
  }
  describe() {
    return `job ${this.id}`;
  }
}

const copy = structuredClone(new Job("a"));
console.log(copy.id); // "a"
console.log(typeof copy.describe); // "undefined"
```

消息边界上应传“纯数据”，不要把主线程对象直接当作跨线程共享对象。

### SharedArrayBuffer 不是默认答案

`SharedArrayBuffer` 与 `Atomics` 可以让多个线程访问同一段内存，但同步、竞态和调试都更难。大多数 Agent 应用只需要消息传递。先设计清晰的数据所有权，再考虑共享内存。

## 请求 ID 与消息协议

如果连续发送两个请求，Worker 可能先完成第二个。不要用“第几个响应”匹配请求。每次请求带唯一 ID，响应原样返回：

```json
{"id":"req-1","type":"run","input":{"text":"hello"}}
{"id":"req-1","type":"result","output":{"text":"done"}}
```

主线程维护 `id -> resolve/reject`：

```js
import { Worker } from "node:worker_threads";

const worker = new Worker(new URL("./echo-worker.mjs", import.meta.url));
const pending = new Map();
let nextId = 1;

worker.on("message", (message) => {
  const entry = pending.get(message.id);
  if (!entry) return;
  pending.delete(message.id);
  clearTimeout(entry.timer);
  if (message.type === "error") entry.reject(new Error(message.error));
  else entry.resolve(message.value);
});

function request(value, { timeoutMs = 5_000 } = {}) {
  const id = `req-${nextId++}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`worker request ${id} timed out`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    worker.postMessage({ id, type: "echo", value });
  });
}

console.log(await request("a"));
await worker.terminate();
```

`echo-worker.mjs`：

```js
import { parentPort } from "node:worker_threads";

parentPort.on("message", (message) => {
  if (message.type !== "echo") return;
  parentPort.postMessage({
    id: message.id,
    type: "result",
    value: message.value,
  });
});
```

这是最小的 RPC：定义消息形状、关联请求、处理超时。Pi 的 RPC 模式、MCP 客户端和 Chord 都在做类似但更完整的工作。

### Worker 失败时必须清空 pending

如果 Worker 崩溃，所有等待响应的 Promise 都会永久挂起，除非主动拒绝它们：

```js
function rejectAll(reason) {
  for (const [id, entry] of pending) {
    clearTimeout(entry.timer);
    entry.reject(reason);
    pending.delete(id);
  }
}

worker.on("error", (error) => rejectAll(error));
worker.on("exit", (code) => {
  if (code !== 0) rejectAll(new Error(`worker exited with code ${code}`));
});
```

忘记这一步，表面上是“偶尔卡住”，实际是 Promise 和内存一起泄漏。

## 有上限的任务队列

Agent 不能收到 100 个请求就同时启动 100 个 Worker。需要有队列和并发上限。

```js
class TaskQueue {
  #limit;
  #active = 0;
  #waiting = [];

  constructor(limit) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error("limit must be a positive integer");
    }
    this.#limit = limit;
  }

  run(task) {
    return new Promise((resolve, reject) => {
      this.#waiting.push({ task, resolve, reject });
      this.#drain();
    });
  }

  #drain() {
    while (this.#active < this.#limit && this.#waiting.length > 0) {
      const entry = this.#waiting.shift();
      this.#active += 1;
      Promise.resolve()
        .then(entry.task)
        .then(entry.resolve, entry.reject)
        .finally(() => {
          this.#active -= 1;
          this.#drain();
        });
    }
  }

  get size() {
    return this.#waiting.length;
  }
}
```

用法：

```js
const queue = new TaskQueue(2);
const jobs = Array.from({ length: 5 }, (_, index) =>
  queue.run(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    return index;
  }),
);

console.log(await Promise.all(jobs));
```

这个实现解决“最多同时跑几个”，但没有解决：

- 队列长度上限。
- 公平性。
- 持久化。
- 进程崩溃后恢复。
- 多进程共享状态。

生产环境需要明确这些语义，而不是只看 Promise 是否都能完成。

```mermaid
flowchart LR
    Req["请求进入"] --> Bound{"队列已满?"}
    Bound -->|是| Reject["快速失败 429<br/>或拒绝连接"]
    Bound -->|否| Queue["等待队列"]
    Queue --> Slot{"有空闲槽位?"}
    Slot -->|否| Queue
    Slot -->|是| Run["运行任务"]
    Run --> Done["完成 / 失败"]
    Done --> Slot
```

### 背压

背压（backpressure）是“下游处理不过来时，让上游慢下来”。至少有三种层次：

1. **连接层**：停止读取 socket，让 TCP 窗口缩小。
2. **队列层**：限制等待任务数，满了返回 `429` 或 `503`。
3. **Worker 层**：限制同时在途的消息数，收到结果后再发下一条。

如果 HTTP 路由无限把任务塞入数组，队列层没有上限，内存仍会耗尽。背压不是某一个 API，而是整条链路的约定。

## 取消：AbortSignal 不会自动穿过线程

主线程的 `AbortController` 不能直接 `postMessage(signal)`。有两种常见做法。

### 协作式取消

发送取消消息，Worker 自己停止：

```js
worker.postMessage({ id, type: "cancel" });
```

Worker 内维护正在运行的任务和取消集合。长循环定期检查：

```js
if (cancelled.has(id)) {
  throw new Error("aborted");
}
```

优点是能清理资源。缺点是恶意或失控的代码可能不检查取消。

### 强制终止

```js
await worker.terminate();
```

这会结束线程，简单可靠，但会丢失 Worker 内未提交状态，也会终止该 Worker 上所有任务。对于“一个 Worker 一个任务”，强制终止最清楚；对于一个 Worker 处理多个 session，必须评估影响范围。

`AgentSession.abort()` 采用分层策略：通知当前 Agent run 停止，同时等待重试、压缩等工作收敛。它不是只调用一次 `process.kill()`。设计取消时，也要区分“请求取消”和“保证已经停止”。

## 错误、重试与幂等

Worker 崩溃后自动重启很诱人，但重试可能重复副作用：

- 重复写文件。
- 重复发送邮件。
- 重复扣费。
- 重复创建会话。

解决方式：

- 给每个操作固定 `requestId`。
- 服务端在事务中记录已处理的 ID。
- 相同 ID 重试返回第一次结果。
- 只有幂等操作可以自动重试。

```mermaid
stateDiagram-v2
    [*] --> Queued
    Queued --> Running: 获得槽位
    Running --> Succeeded: 正常返回
    Running --> Failed: 抛错/崩溃
    Failed --> WaitingRetry: 可重试
    WaitingRetry --> Running: 退避后重试
    Failed --> Dead: 不可重试或次数耗尽
    Succeeded --> [*]
    Dead --> [*]
```

重试要有上限和退避时间。立即无限重试通常只会放大故障。

## Worker 泄漏的常见原因

### 1. 没有退出

Worker 默认会让进程保持存活。若 Worker 内还有事件循环工作，主线程调用 `process.exit()` 前要显式 `terminate()`。

### 2. 每个请求都新建 Worker

频繁创建线程有成本。可以根据负载使用固定池、按 session 复用，或让短任务留在主线程。选择取决于隔离和吞吐目标。

### 3. 监听器不断累积

每次请求都 `worker.on("message", ...)`，又没有移除，会重复处理旧响应。用 `once()` 或统一的分发器。

### 4. 崩溃后不清理 pending

如前述，等待表会永久保留 Promise。

### 5. 重启风暴

Worker 每次启动就崩溃，监控器立刻重启，CPU 被占满。p2 用“60 秒内最多 5 次”的窗口限制这类循环：

```mermaid
flowchart TD
    Crash["Worker 崩溃"] --> Count{"60 秒内达到 5 次?"}
    Count -->|否| Restart["重启 Worker"]
    Count -->|是| Stop["停止自动重启<br/>等待用户或上层 Retry"]
```

具体常量在 `apps/p2/src/hosts/session-workers.ts`：`CRASH_RESTARTS = 5`、`CRASH_WINDOW_MS = 60_000`。

## p2 的 session worker 案例

`apps/p2` 是明确的 prototype，不属于稳定核心。这里只用它说明真实系统如何组合 Worker。

根据 `apps/p2/src/hosts/session-workers.ts`：

- 每个 session 一个 Worker，第一次被持有时启动。
- 一个 Worker 没有引用、调用或 Durable task 时，默认空闲 5 分钟停止：`300_000` 毫秒。
- 运行中的 Worker 若 60 秒内不能跟随 relocation，会被重启。
- 崩溃重启限制为 `CRASH_RESTARTS = 5`，窗口 `CRASH_WINDOW_MS = 60_000`。
- 每个 session 的操作通过 `#operations` 串行化，避免移动、暂停、重试互相踩踏。
- Worker 有 generation，旧代的消息不能冒充新代。
- Worker 失败原因会被保留，直到 retry。

概念图：

```mermaid
flowchart TB
    Client["Web / TUI 客户端"] --> Server["p2 server"]
    Server --> Registry["SessionWorkers"]
    Registry --> W1["session A worker"]
    Registry --> W2["session B worker"]
    Registry --> DB["Durable / store"]
    W1 --> P["Pi Agent runtime"]
    W2 --> P
    W1 -. "崩溃/空闲" .-> Registry
    Registry -. "重启/停止" .-> W1
```

这不表示 p2 是安全多租户沙箱。README 明确说明 owner 对 server 和 Worker 有完整控制；下载的 TUI 有额外限制，但底层仍没有完整操作系统沙箱。生产设计不能只依赖 Worker。

### 为什么按 session 分 Worker

- 一个会话的阻塞工作不直接卡住其他会话。
- 会话内存状态集中在一个执行上下文。
- 会话崩溃的影响范围较小。
- 可以为每个会话做 generation、重启和空闲回收。

代价是：

- 内存开销更高。
- 跨会话共享数据需要 store 或消息。
- 调度、锁和迁移更复杂。
- 仍需限制每个用户可启动的 Worker 数。

## 练习

1. 把最小 Worker 改成接收多个任务，用 `id` 关联响应。
2. 让 Worker 抛出异常，观察 `error` 和 `exit`，确保所有 pending 都 reject。
3. 给 `TaskQueue` 增加最大等待数，超过时立即 reject。
4. 用一个 Worker 运行可取消的循环，先用消息取消，再用 `terminate()`，比较结果。
5. 设计一个幂等的 `createRun` 请求，说明 `requestId` 应保存在哪里。
6. 说明为什么“Worker 读不到主线程变量”不等于“Worker 不能读文件”。

### 三种并发像三条不同的路

| 方式 | 瓶颈 | 适合 | 不代表 |
|---|---|---|---|
| async I/O | 等网络、磁盘 | HTTP、文件、数据库 | 多核并行计算 |
| `worker_threads` | CPU 计算 | 压缩、解析、图像处理 | 安全沙箱 |
| `child_process` | 崩溃隔离、外部程序 | git、shell、独立服务 | 免费轻量 |

Worker 与主线程同进程不同线程，伪造崩溃隔离是危险误解；需要强隔离时要独立进程或容器。

### Worker 之间靠消息，不靠共享内存

`postMessage()` 使用 structured clone：能传对象、`Map`、`Set`、`ArrayBuffer`、Error，但传不了函数。请求要带 `id`，主线程维护 pending Map；Worker 失败或退出时必须 reject 所有 pending，否则调用方永远挂着。

`AbortSignal` 不能直接穿线程，要发取消消息让 Worker 协作式停止；强制 `terminate()` 是兜底。共享内存（`SharedArrayBuffer`）只有在确实需要且能处理竞态时才用。

## 自测

6. 为什么 Worker 失败时要清空 pending 的 Promise？

7. 为什么不能把 `AbortSignal` 直接 `postMessage` 给 Worker？

### 参考答案

::: details 第 6 题 · 调用方还在等一个不会来的结果

请求发出后主线程的 Promise 挂在 pending Map 上。Worker 异常退出时若只打印日志，Promise 既不 resolve 也不 reject，上层请求会永远卡住。

正确做法是在 `error`/`exit` 事件里 reject 全部 pending，并让任务队列把名额释放给下一个任务。

:::

::: details 第 7 题 · Signal 不是可结构化克隆的值

`AbortSignal` 带着事件监听与内部状态，structured clone 无法传递它；即使传过去也不是同一个 abort 源。

应发一条 `{ type: "cancel", id }` 消息，Worker 自己检查标志位并停止；必要时主线程 `terminate()` 强制结束。

:::

## 常见误解

- **“Worker 是子进程。”** 不是。Worker 在同一进程内，拥有独立 JavaScript 线程。
- **“structured clone 等于 JSON。”** 它能复制更多类型，但也有明确限制；函数不可复制。
- **“postMessage 的到达顺序就是任务执行顺序。”** 消息有顺序，异步任务完成没有全局顺序。
- **“terminate 之后业务状态一定一致。”** 强制终止会丢掉未完成写入，需要事务或幂等补偿。
- **“并发越高吞吐越高。”** 超过资源容量后，切换、内存和队列延迟会让吞吐下降。

## 下一章

[第 75 章 React UI 与流式渲染](75-react-ui.md) 会把 HTTP、SSE 和 Agent 事件接到浏览器界面，展示用户看到的加载、流式文本和错误状态。
