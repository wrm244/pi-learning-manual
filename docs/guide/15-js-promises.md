---
title: "第 15 章 Promise 与异步组合"
description: "理解 Promise 的状态、执行顺序、链式调用、错误传播和并发组合。Agent 的一次请求往往同时涉及网络流、工具进程、文件读写和用户取消，Promise 是组织这些异步工作的基础。"
---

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

### 用快递单理解 Promise

把 `fetch()` 想象成寄快递：调用时你不会抱着包裹等，而是拿到一张**快递单号**（Promise）。这张单子有三种状态：

| 状态 | 生活含义 | 代码含义 |
|---|---|---|
| `pending` | 包裹还在路上 | 结果还没出来 |
| `fulfilled` | 签收成功 | `resolve(value)`，可用 `.then` 取到值 |
| `rejected` | 派送失败 | `reject(error)`，可用 `.catch` 处理 |

两个关键性质：状态一旦从 `pending` 变成另外两者之一就**不可再改**（不会先成功又失败）；`executor` 里同步抛出的错误会被自动转成 `rejected`，不需要手动调用 `reject`。

很多人以为 `.then()` 是“等到那一刻再注册”，其实是**提前登记收货方式**：包裹到了自动按登记的方式处理。所以哪怕 Promise 早已完成，再挂一个 `.then()` 依然会执行——只是排到微任务队列里稍后运行（第 6 章）。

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

### 组合器速查表

| 方法 | 全部成功时 | 有失败时 | 典型用途 |
|---|---|---|---|
| `Promise.all([a, b])` | 按**输入顺序**返回结果数组 | 第一个失败立刻拒绝，但其他任务继续跑 | 互不依赖的数据都要到齐 |
| `Promise.allSettled([a, b])` | 返回每个任务的 `status` 与值／原因 | 永不拒绝，全部结束后统一处理 | 批量操作要知道谁成功谁失败 |
| `Promise.race([a, b])` | 第一个**完成**的结果（成功或失败都算） | 第一个 rejection 就是结果 | 超时竞争 |
| `Promise.any([a, b])` | 第一个**成功**的结果 | 全部失败才拒绝（`AggregateError`） | 多源备份，取最快可用者 |

最容易混的是 `race` 与 `any`：`race` 谁先有结果算谁（失败也算），`any` 只认成功，个别失败会被忽略到最后一个失败。判断口诀：要“第一个到终点的”用 `race`，要“第一个成功的”用 `any`。

## 自测

1. Promise executor 是同步还是异步执行？
2. `.then()` 中不返回内部 Promise 会发生什么？
3. `Promise.all` 的结果顺序按什么决定？
4. `Promise.all` 有一个失败时，其他任务会自动取消吗？
5. `Promise.any` 与 `Promise.race` 的区别是什么？
6. 为什么 `Promise.all` 拒绝后，其他任务仍在继续运行？
7. `Promise.all` 的结果顺序由哪个因素决定——完成顺序还是输入顺序？


### 参考答案

::: details 第 1 题 · 执行器同步运行
executor 是同步执行的：`new Promise(executor)` 在构造时立刻调用 `executor`，`resolve` / `reject` 只是登记结果。真正延后的是 `.then` 回调，它被放入微任务队列。

因此示例的输出顺序是 `A`、`B`、`C`、最后才是 `D value`。不要把“创建了 Promise”当成“回调已经执行”，否则会误判初始化副作用的先后顺序。
:::

::: details 第 2 题 · 不返回就断链
`then` 回调的返回值决定下一个 Promise 的状态。没有 `return` 时返回 `undefined`，链会立刻以 `undefined` 继续，内部那个 Promise 完全脱链：`wrong()` 在内部任务完成前就结束了。

如果内部 Promise 后来 reject，它没有接到外层链上，会变成未处理的 rejection。规则是：返回普通值，下一环收到该值；返回 Promise，链等它完成；不返回，链拿到 `undefined`。
:::

::: details 第 3 题 · 结果按输入顺序
`Promise.all` 的结果数组按输入数组的位置排列，不按完成顺序。`delay("slow", 300)` 与 `delay("fast", 100)` 并发时，先完成的是 fast，但输出仍是 `["slow", "fast"]`。

这正是 Pi 的 `agent-loop.ts` 能安全并行的原因：工具结果按 assistant 原始 `toolCall` 的顺序生成，第二个工具先结束也不会让结果和 `toolCallId` 错配。总耗时接近最慢的那个任务。
:::

::: details 第 4 题 · 失败不自动取消
不会。`Promise.all` 在第一个 rejection 时立刻让聚合 Promise 变为 rejected，但其余任务已经在运行，不会被自动停止，它们仍可能完成、产生副作用，甚至之后产生未处理的 rejection。

Promise 本身没有 `cancel()`。要真正停止，必须把同一个 `AbortSignal` 传给底层 API（如 `fetch`），由底层操作观察到信号后退出；不传信号时只能等它自己结束。
:::

::: details 第 5 题 · any 与 race 的语义
`Promise.race` 取第一个 settle 的结果，成功或失败都算“赢”；因此常用于超时：`timeoutAfter(3000)` 先 reject，整体就 reject。

`Promise.any` 只认第一个成功；某个任务失败会被忽略，只有全部失败才 reject，错误是携带所有原因的 `AggregateError`。选哪个取决于业务问题是“最快结束”还是“最快成功”，两者不能混用。
:::

::: details 第 6 题 · 拒绝不是取消

`Promise.all` 只是在“等”多个 Promise，它并不掌握取消每个底层操作的开关。某个任务 reject 后，`all` 返回的 Promise 立刻拒绝，但其他 Promise 对应的网络请求、文件读取、子进程仍会继续执行。

真正要取消，必须在创建每个任务时把同一个 `AbortSignal` 传进去并调用 `controller.abort()`（第 28 章）。`.catch()` 只能处理“我已经知道失败”，不能让已经发出的请求凭空消失。

:::

::: details 第 7 题 · 按输入顺序，不按完成顺序

`Promise.all` 按传入数组的**位置**组装结果：即使第二个任务先完成，结果数组里它仍排在第二个位置。这正是它适合“同时发起多个请求、按固定顺序渲染”的原因。

想观察真实完成顺序，需要在每个任务里自己打印时间戳，或逐个用 `Promise.race` 取最先完成的。本章“实验”就是让你对比这两种顺序。

:::
## 练习

1. 写三个延迟函数，让完成时间分别为 300、100、200 毫秒，比较 `Promise.all` 的输出顺序和日志时间。
2. 把 `Promise.all` 中的一个任务改为 reject，观察另一个任务是否真的停止。
3. 写一个 `withTimeout(task, ms)`，超时后拒绝，但说明它不能强制停止原任务。
4. 把本章的回调风格示例依次改写成 `.then()` 和 `async/await` 两种版本。

## 在 Pi 中继续观察

阅读 `packages/coding-agent/src/core/tools/file-mutation-queue.ts`，思考多个文件修改请求为什么需要排队。再阅读第 16 章，把 Promise 链改写为 `async/await`，并比较可读性。

下一章：[第 16 章 async/await 与并发顺序](16-js-async-await.md)。
