# 第 15 章 Promise 与异步组合

## 本章目标

理解 Promise 的状态、执行顺序、链式调用、错误传播和并发组合。Agent 的一次请求往往同时涉及网络流、工具进程、文件读写和用户取消，Promise 是组织这些异步工作的基础。

## 前置知识

- 会定义和调用函数。
- 知道回调可以稍后执行。
- 能读懂箭头函数和对象解构。

## 关键术语

| 术语 | 含义 |
|---|---|
| executor | `new Promise()` 接收的函数，创建 Promise 时同步执行 |
| settle | Promise 从 pending 变为 fulfilled 或 rejected |
| 链式调用 | 用 `.then()`、`.catch()`、`.finally()` 继续处理结果 |
| 并发 | 多个任务已经启动，等待它们分别完成 |
| 竞态 | 多个异步任务的结果顺序不确定，可能影响最终状态 |
| `AggregateError` | `Promise.any` 全部失败时携带多个错误的错误对象 |

## 从回调到 Promise

回调风格：

```js
function readLater(callback) {
  setTimeout(() => {
    callback("done");
  }, 100);
}

readLater((value) => {
  console.log(value);
});
```

Promise 风格：

```js
function readLater() {
  return new Promise((resolve) => {
    setTimeout(() => resolve("done"), 100);
  });
}

readLater().then((value) => {
  console.log(value);
});
```

Promise 表示“未来会有一次结果”。它把一个结果分成两条路：

- 成功：`resolve(value)`。
- 失败：`reject(error)`。

## Promise 的三种状态

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Fulfilled: resolve(value)
    Pending --> Rejected: reject(error)
    Fulfilled --> [*]
    Rejected --> [*]
```

- `pending`：还没有结果。
- `fulfilled`：成功，拥有一个值。
- `rejected`：失败，拥有一个原因，通常是 `Error`。

状态只能改变一次。第一次 `resolve` 或 `reject` 后，后续调用无效。

```js
const promise = new Promise((resolve, reject) => {
  resolve("first");
  resolve("second");
  reject(new Error("ignored"));
});

promise.then(console.log); // first
```

## 执行器是同步运行的

`new Promise(executor)` 会立即同步执行 `executor`，但 `then` 回调稍后进入微任务队列。

```js
console.log("A");

new Promise((resolve) => {
  console.log("B");
  resolve("value");
}).then((value) => {
  console.log("D", value);
});

console.log("C");
```

输出顺序：

```text
A
B
C
D value
```

不要把“创建了 Promise”理解成“回调已经执行”。Promise 只负责登记结果处理，真正的调度由事件循环完成。

## `.then()` 返回新 Promise

链式调用最容易出错的地方是忘记返回：

```js
async function wrong() {
  Promise.resolve(1).then((value) => value + 1);
}

async function right() {
  return Promise.resolve(1).then((value) => value + 1);
}
```

`wrong()` 会立刻结束，因为它没有等待内部 Promise。`right()` 会返回一个最终得到 `2` 的 Promise。

链式规则：

```js
Promise.resolve(1)
  .then((value) => value + 1)
  .then((value) => {
    console.log(value); // 2
    return value * 10;
  })
  .then((value) => {
    console.log(value); // 20
  });
```

如果 `then` 回调返回普通值，下一个 `then` 收到这个值；如果返回 Promise，链会等待它完成。

## 错误会沿链传播

```js
Promise.resolve("input")
  .then((value) => {
    throw new Error("处理失败");
  })
  .then(() => {
    console.log("不会执行");
  })
  .catch((error) => {
    console.error(error.message);
  })
  .finally(() => {
    console.log("总会执行");
  });
```

规则：

- `then` 回调抛错，结果 Promise 变为 rejected。
- 中间任意一步 rejected，后面的成功回调会被跳过。
- 最近的 `catch` 处理错误。
- `catch` 如果返回普通值，链会恢复为 fulfilled。
- `finally` 不改变原值，也不吞掉原错误，除非它自己抛错或返回 rejected Promise。

## `Promise.all`：全部成功或第一个失败

```js
const [readme, pkg] = await Promise.all([
  readFile("README.md", "utf8"),
  readFile("package.json", "utf8"),
]);
```

特点：

- 同时启动所有任务。
- 结果顺序与输入顺序一致，不按完成顺序。
- 任意一个失败，返回的 Promise 立刻 rejected。
- 其他任务不会自动取消，它们仍可能继续运行。

Agent 并行执行多个独立只读工具时，常见这种模式。独立任务并行可以降低总延迟。

Pi 的 `packages/agent/src/agent-loop.ts` 中，准备阶段会把可并行的工具调用收集成函数数组，再用 `Promise.all` 等待：

```ts
const orderedFinalizedCalls = await Promise.all(
  finalizedCalls.map((entry) =>
    typeof entry === "function" ? entry() : Promise.resolve(entry),
  ),
);
```

这段代码的关键不只是“并行”。`Promise.all` 返回的数组仍按输入位置排列，所以后面可以按原始工具调用顺序生成工具结果。即使第二个工具先完成，结果也不会和它的 `toolCallId` 错配。

可以把它画成一张时间线：

```mermaid
sequenceDiagram
    participant Loop as Agent Loop
    participant A as 工具 A（慢）
    participant B as 工具 B（快）
    Loop->>A: 启动
    Loop->>B: 启动
    B-->>Loop: 先完成
    A-->>Loop: 后完成
    Note over Loop: Promise.all 等待全部
    Loop->>Loop: 结果仍放回 A、B 的原始位置
```

## `Promise.allSettled`：等待全部结束

```js
const results = await Promise.allSettled([
  checkProvider("openai"),
  checkProvider("anthropic"),
]);

for (const result of results) {
  if (result.status === "fulfilled") {
    console.log("成功", result.value);
  } else {
    console.log("失败", result.reason);
  }
}
```

它适合“每项都要报告结果”的场景，例如健康检查、多个可选数据源、批量迁移。它不会因为一个失败而提前结束。

## `Promise.race` 与 `Promise.any`

`Promise.race` 取第一个“完成”的结果，无论成功还是失败：

```js
const result = await Promise.race([
  fetch("http://localhost:3000/a"),
  timeoutAfter(3000),
]);
```

`Promise.any` 取第一个成功结果；只有全部失败才 reject，错误类型是 `AggregateError`：

```js
const result = await Promise.any([
  queryProviderA(),
  queryProviderB(),
]);
```

使用前要明确业务语义：是“最快结束”，还是“最快成功”？两者不同。

## 并发与顺序

下面写法是顺序执行：

```js
const first = await taskA();
const second = await taskB();
```

总耗时接近两者之和。

下面写法是并发启动：

```js
const [first, second] = await Promise.all([
  taskA(),
  taskB(),
]);
```

总耗时接近较慢的那个。但如果 `taskB` 依赖 `first`，就不能并行：

```js
const first = await taskA();
const second = await taskB(first);
```

判断标准不是“是否用了 `Promise.all`”，而是“两个任务之间有没有数据依赖”。

## Promise 不能真正取消

Promise 本身没有 `cancel()`。常见的“取消”是给底层操作传 `AbortSignal`：

```js
const controller = new AbortController();

const response = await fetch("http://localhost:3000/slow", {
  signal: controller.signal,
});

controller.abort();
```

调用 `abort()` 只是通知支持 Signal 的 API 停止工作。普通 Promise 仍可能继续运行，直到它自己的逻辑观察到信号。第 28 章会详细讲 `AbortSignal`。

## 常见错误

### 把 Promise 包在多余的新 Promise 里

如果库已经返回 Promise，直接返回即可：

```js
// 不必要
function load() {
  return new Promise((resolve, reject) => {
    readFile("a.txt", "utf8").then(resolve, reject);
  });
}

// 更简单
function load() {
  return readFile("a.txt", "utf8");
}
```

### 忘记处理 rejection

```js
void riskyOperation();
```

`void` 只表示“我不使用返回值”，不会捕获错误。如果没有内部处理，应显式 `.catch()` 或在调用链上层 `try/catch`。

### 在循环中误用异步回调

```js
for (const item of items) {
  Promise.resolve().then(() => save(item)); // 没有等待
}
```

需要等待时使用：

```js
for (const item of items) {
  await save(item);
}
```

需要并发时先收集 Promise：

```js
await Promise.all(items.map((item) => save(item)));
```

## 读异步代码时先问三件事

看到一段 Promise 或 `await`，不要马上从头逐行猜。先确定三个问题：

1. 这个异步操作的“结果”是什么？是文本、工具结果，还是一个没有返回值的确认？
2. 失败会从哪里抛出，最近的 `try/catch` 或 `.catch()` 在哪里？
3. 这里是并发启动，还是等上一个完成后再启动下一个？

| 写法 | 启动时机 | 是否等待上一个 | 结果顺序 |
|---|---|---|---|
| `await a(); await b();` | `b` 在 `a` 完成后启动 | 是 | 固定 |
| `Promise.all([a(), b()])` | 两个都立即启动 | 否 | 按输入数组 |
| `for ... await a(item)` | 下一轮在上一轮完成后 | 是 | 固定 |
| `items.map(item => a(item))` | 每个回调被调用时启动 | 否 | 数组顺序固定，完成顺序不固定 |
| 不 `await` 也不 `.catch()` | 立即启动并脱离当前控制流 | 否 | 无可靠保证 |

最后一种不是“后台任务”的同义词。未处理的 rejection 可能触发进程级错误，资源也可能在调用者以为结束时仍在运行。

## 实验：观察并发完成顺序

创建 `/tmp/promise-order.mjs`：

```js
function delay(name, ms) {
  return new Promise((resolve) => {
    setTimeout(() => resolve(name), ms);
  });
}

const all = await Promise.all([
  delay("slow", 300),
  delay("fast", 100),
]);

console.log(all); // ["slow", "fast"]，按输入顺序

const settled = await Promise.allSettled([
  Promise.reject(new Error("bad")),
  Promise.resolve("ok"),
]);

console.log(settled);
```

运行：

```bash
node /tmp/promise-order.mjs
```

## 自测

1. Promise executor 是同步还是异步执行？
2. `.then()` 中不返回内部 Promise 会发生什么？
3. `Promise.all` 的结果顺序按什么决定？
4. `Promise.all` 有一个失败时，其他任务会自动取消吗？
5. `Promise.any` 与 `Promise.race` 的区别是什么？

## 练习

1. 写三个延迟函数，让完成时间分别为 300、100、200 毫秒，比较 `Promise.all` 的输出顺序和日志时间。
2. 把 `Promise.all` 中的一个任务改为 reject，观察另一个任务是否真的停止。
3. 写一个 `withTimeout(task, ms)`，超时后拒绝，但说明它不能强制停止原任务。
4. 把本章的回调风格示例依次改写成 `.then()` 和 `async/await` 两种版本。

## 在 Pi 中继续观察

阅读 `packages/coding-agent/src/core/tools/file-mutation-queue.ts`，思考多个文件修改请求为什么需要排队。再阅读第 16 章，把 Promise 链改写为 `async/await`，并比较可读性。

下一章：[第 16 章 async/await 与并发顺序](16-js-async-await.md)。
