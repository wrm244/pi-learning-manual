---
title: "第 16 章 async/await 与并发顺序"
description: "掌握 `async` 函数、`await` 的暂停与恢复、顺序和并发、错误处理、异步迭代。目标是能读懂 Pi 中大量出现的异步方法，并能判断一段代码到底在等待什么。"
---

# 第 16 章 async/await 与并发顺序

## 本章目标

掌握 `async` 函数、`await` 的暂停与恢复、顺序和并发、错误处理、异步迭代。目标是能读懂 Pi 中大量出现的异步方法，并能判断一段代码到底在等待什么。

## 前置知识

- 理解 Promise 的 pending、fulfilled、rejected 三种状态。
- 会使用 `try/catch`。
- 知道回调函数可以稍后执行。

## 关键术语

| 术语 | 含义 |
|---|---|
| 暂停 | 当前 `async` 函数停在 `await` 处，让出控制权 |
| 恢复 | Promise 完成后，引擎继续执行 `await` 后面的代码 |
| 顶层 `await` | 直接写在 ESM 模块最外层的 `await` |
| 异步迭代 | 用 `for await...of` 逐个等待异步产出的值 |
| 并发池 | 限制同时运行的任务数量，再分批完成全部任务 |

## `async` 函数总是返回 Promise

```js
async function add(a, b) {
  return a + b;
}

const result = add(1, 2);
console.log(result); // Promise { 3 }
```

调用 `async` 函数不会立刻得到返回值，而是得到 Promise。即使函数体没有 `await`，规则也一样。

```js
const value = await add(1, 2);
console.log(value); // 3
```

`async` 函数中抛出错误，等价于返回 rejected Promise：

```js
async function fail() {
  throw new Error("失败");
}

fail().catch(console.error);
```

### 用点菜理解 async/await

`async function` 像餐厅接单：你点完菜立刻拿到**取餐号**（Promise），厨师（底层 I/O 与事件循环）在后台做菜。`await` 像站在取餐口等叫号——你（这个函数）暂停在这里，但厨房没停，其他顾客照常点餐（Node 没被阻塞）。

```js
async function order() {
  const dish = await cook(); // 暂停在取餐口，不是关闭厨房
  return dish;               // 返回值变成“取餐号里的菜”
}
```

三条要一起记：**1)** `async` 函数无论 `return` 什么，调用者拿到的都是 Promise；**2)** `await` 只暂停当前 async 函数，不暂停整个进程；**3)** `await` 后面的代码被安排到微任务里恢复（第 6 章），所以它不会插进当前同步代码的下一行之间。

## `await` 做了什么

`await promise` 会：

1. 暂停当前 `async` 函数的执行。
2. 把控制权交还调用者。
3. 等 Promise 完成后恢复函数。
4. 成功时返回完成值，失败时在 `await` 处抛出异常。

```js
async function run() {
  console.log("1");
  const value = await Promise.resolve("2");
  console.log(value);
  console.log("3");
}

run();
console.log("outside");
```

输出：

```text
1
outside
2
3
```

`await` 暂停的是当前函数，不会暂停整个进程。其他任务仍可运行。

另一个容易忽略的细节：`async` 函数被调用后会立即同步执行，直到遇到第一个 `await`。它不是“整个函数自动延后”。

```js
async function run() {
  console.log("函数开始");
  await Promise.resolve();
  console.log("await 之后");
}

console.log("调用前");
run();
console.log("调用后");
```

输出是：

```text
调用前
函数开始
调用后
await 之后
```

时间线可以画成这样：

```mermaid
sequenceDiagram
    participant Main as 主流程
    participant Run as run()
    participant Micro as 微任务队列
    Main->>Main: 打印“调用前”
    Main->>Run: 调用 run()
    Run->>Run: 打印“函数开始”
    Run->>Micro: await 注册恢复点
    Run-->>Main: 暂停并返回 Promise
    Main->>Main: 打印“调用后”
    Micro->>Run: 恢复执行
    Run->>Run: 打印“await 之后”
```

理解这一点后，读 Pi 的 `async` 方法时要问：调用后立即执行到哪一行？第一次真正让出控制权在哪里？

## 顺序等待

```js
const user = await loadUser();
const sessions = await loadSessions(user.id);
const messages = await loadMessages(sessions[0].id);
```

每一步依赖上一步，必须顺序执行。这种代码清楚表达了依赖关系。

如果实际没有依赖，却仍然顺序等待，就会浪费时间：

```js
const readme = await readFile("README.md", "utf8");
const pkg = await readFile("package.json", "utf8");
```

两个文件读取互不依赖，可以并发：

```js
const [readme, pkg] = await Promise.all([
  readFile("README.md", "utf8"),
  readFile("package.json", "utf8"),
]);
```

注意：传入 `Promise.all` 的数组元素是已经启动的 Promise，不能写成：

```js
await Promise.all([
  () => readFile("README.md", "utf8"),
  () => readFile("package.json", "utf8"),
]);
```

这个数组里是两个函数，不会执行。需要写成 `readFile(...)` 调用，或者使用 `Promise.all(files.map(load))`。

## 在循环中等待

顺序处理：

```js
for (const file of files) {
  await process(file);
}
```

并发处理：

```js
await Promise.all(files.map((file) => process(file)));
```

`forEach` 不会等待异步回调：

```js
files.forEach(async (file) => {
  await process(file);
});
```

这段代码会立刻继续，且无法把回调中的 rejection 交回外层。需要等待时使用 `for...of` 或 `Promise.all`。

并发数量也要控制。`Promise.all` 会一次启动全部任务；文件很多或网络请求很多时，可能耗尽文件描述符或触发限流。实现一个简单的并发池：

```js
async function mapLimit(items, limit, task) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      results[index] = await task(items[index], index);
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    () => worker(),
  );
  await Promise.all(workers);
  return results;
}
```

## 错误传播

```js
async function loadConfig() {
  const text = await readFile("config.json", "utf8");
  return JSON.parse(text);
}

try {
  const config = await loadConfig();
  console.log(config);
} catch (error) {
  console.error("配置读取失败", error);
}
```

`await` 会把 rejected Promise 转换成抛出的异常，所以可以用普通的 `try/catch`。

不要在每个函数里都捕获并吞掉错误：

```js
async function load() {
  try {
    return await readFile("a.txt", "utf8");
  } catch {
    return "";
  }
}
```

如果调用方需要知道失败原因，吞掉错误会造成难以定位的问题。只在当前层确实能处理错误时捕获。否则让错误继续向上传递，并添加必要上下文：

```js
try {
  await loadSession(path);
} catch (error) {
  throw new Error(`无法加载 Session: ${path}`, { cause: error });
}
```

### `return await` 与 `return` 的边界

在 `try/catch` 中，常见两种写法：

```js
async function loadA() {
  return readConfig();
}

async function loadB() {
  try {
    return await readConfig();
  } catch (error) {
    console.error("读取失败", error);
    throw error;
  }
}
```

`loadA` 会把 `readConfig()` 的 rejection 直接交给调用者。即使把 `return readConfig()` 包在 `try/catch` 里但不加 `await`，`catch` 也不会捕获这个异步 rejection，因为函数在 Promise 完成前已经把那个 Promise 返回了。

`loadB` 在 `try` 中 `await`，所以 rejection 会在当前函数内变成一个抛出的异常，`catch` 才能处理它。需要局部记录日志、转换错误或补充上下文时，`return await` 有明确作用；没有这些需求时，直接返回 Promise 更简洁。

## 并发中的错误

`Promise.all` 在第一个 rejection 时返回，但其他任务可能继续运行，甚至之后产生未处理的 rejection。

```js
try {
  await Promise.all([taskA(), taskB(), taskC()]);
} catch (error) {
  console.error(error);
}
```

如果必须等待所有任务并分别报告，使用 `Promise.allSettled`。如果失败时要停止其他任务，需要传递同一个 `AbortSignal`，不能只依赖 `Promise.all`。

## `for await...of` 异步迭代

异步生成器可以按需产生流式数据：

```js
async function* numbers() {
  yield 1;
  await new Promise((resolve) => setTimeout(resolve, 10));
  yield 2;
  yield 3;
}

for await (const value of numbers()) {
  console.log(value);
}
```

它适合：

- 逐行读取大文件。
- 消费流式模型事件。
- 从队列中持续取任务。
- 处理分页 API。

普通数组仍然使用 `for...of`。异步迭代器用于“下一个值本身需要等待”的序列。

## 顶层 `await`

ESM 模块顶层可以写：

```js
const response = await fetch("http://localhost:3000/health");
export const ok = response.ok;
```

这会让导入该模块的模块等待初始化完成。在应用入口可以使用，但库模块应优先提供显式初始化函数，避免模块图加载失控。

## `async` 与事件回调

事件系统通常不关心回调返回的 Promise：

```js
emitter.on("message", async (message) => {
  await handle(message);
});
```

如果 `handle` 抛错，事件发送方通常不知道。必须由监听器自己处理：

```js
emitter.on("message", (message) => {
  void handle(message).catch((error) => {
    console.error(error);
  });
});
```

Pi 的 Agent 事件消费者需要注意这一点。事件处理逻辑的异常不能假定会被 Agent Loop 自动捕获。

## 实验：验证执行顺序

```js
console.log("start");

async function inner() {
  console.log("inner:before-await");
  await Promise.resolve();
  console.log("inner:after-await");
}

inner();

console.log("end");
```

输出中 `end` 在 `inner:after-await` 之前。理解这一点，有助于读懂流式事件和工具执行之间的交错顺序。

### 循环等待：先问“下一轮是否依赖这一轮”

| 场景 | 写法 | 效果 |
|---|---|---|
| 下一步必须用上一步结果 | `const a = await f(); const b = await g(a);` | 串行，正确 |
| 各项互不依赖，但想一起完成 | `await Promise.all(items.map(x => f(x)))` | 并发，最快 |
| 互不依赖但要限制同时在跑的数量 | `mapLimit`（本章练习 3） | 分批并发 |
| 数据一个一个流过来，逐个处理 | `for await...of` | 来一个处理一个 |

口诀：**`await` 写在循环体里 = 一轮一轮等；`await` 写在循环外 = 所有任务先创建再一起等。** Pi 的流式响应处理用的就是第四种。

## 自测

1. `async` 函数没有 `return` 时返回什么？
2. `await` 会阻塞整个 Node 进程吗？
3. 为什么 `forEach(async () => {})` 不能保证等待完成？
4. `Promise.all` 中一个任务失败后，其他任务一定会停止吗？
5. 什么情况下应该使用 `for await...of`？
6. `for (const x of items) { await f(x) }` 与 `await Promise.all(items.map(f))` 分别什么时候用？
7. 为什么说 `await` 不阻塞 Node 进程？


### 参考答案

::: details 第 1 题 · 没有 return 也返回 Promise
返回一个已 fulfilled、值为 `undefined` 的 Promise，而不是 `undefined` 本身。`async` 的规则是统一包装：`return a + b` 得到 `Promise { 3 }`，没有 `return` 等价于 `return undefined`。

函数体抛错则返回 rejected Promise，所以调用方要用 `await` 或 `.catch()` 才能拿到结果或错误。
:::

::: details 第 2 题 · await 只暂停当前函数
不会。`await` 只暂停当前 `async` 函数，把控制权交还调用者；其他同步代码、定时器和 I/O 回调照常运行。

例如 `run()` 里打印 `1` 后 `await`，外层先打印 `outside`，恢复后才打印 `2`、`3`。真正阻塞进程的是同步死循环或长时间计算，不是 `await`。这也是 Agent Loop 在等待模型时仍能处理取消和事件的原因。
:::

::: details 第 3 题 · forEach 丢弃返回值
`forEach` 不消费回调的返回值，`async` 回调返回的 Promise 被直接丢掉。循环同步跑完就返回，没有任何机制等待这些 Promise；回调里的 rejection 也无法交回外层。

需要顺序等待用 `for (const file of files) await process(file)`；需要并发用 `await Promise.all(files.map((file) => process(file)))`。
:::

::: details 第 4 题 · 其余任务仍会运行
不一定，通常不会。`Promise.all` 在第一个 rejection 时立即返回，但其他任务已经在执行，没有自动取消机制，甚至可能在之后产生未处理的 rejection。

失败时若要停止其余任务，必须让它们共享同一个 `AbortSignal`；若需要每项的结果，用 `Promise.allSettled`，它等全部结束并逐项报告 `fulfilled` / `rejected`。
:::

::: details 第 5 题 · 异步迭代的适用场景
当下一个值本身需要异步获得时：逐行读取大文件、消费流式模型事件、从队列中持续取任务、处理分页 API。`for await...of` 会等到当前值就绪再取下一个，天然形成背压。

普通数组用 `for...of` 即可；异步迭代器用于“下一个值本身需要等待”的序列，用 `yield` 逐个产出。
:::

::: details 第 6 题 · 依赖关系决定写法

循环里 `await` 让每一轮等待完成后才进入下一轮，适合下一轮依赖上一轮结果的场景（如先建目录再写文件）。`Promise.all(items.map(f))` 先把所有任务创建出来再一起等，适合互不依赖的场景（如同时读取多个文件）。

判断时不要凭“看起来更快”选，而要问：“第二步需要第一步的输出吗？”需要就必须串行；不需要就并发。还要考虑外部限制：对同一 API 同时发 100 个请求可能被限流，这时用 `mapLimit` 折中。

:::

::: details 第 7 题 · 暂停的是函数，不是进程

`await` 把当前 async 函数挂起并把控制权交还调用者，Node 的事件循环（event loop）继续处理其他任务（HTTP 请求、定时器、其他会话）。等底层 Promise 完成，函数才从微任务队列恢复。

验证方法：写一个 `async` 函数等待 1 秒，紧接着在同步代码里 `setInterval` 每秒打印一次。你会看到定时器照常打印，证明进程没有被阻塞。若误用 `while` 空转等待，进程才会真的卡死。

:::
## 练习

1. 给本章的 `run()` 增加 `setTimeout` 和第二个 `await`，先写出预期输出再运行。
2. 把三个有依赖的异步操作写成顺序版本，再判断第二步是否真的依赖第一步。
3. 实现 `mapLimit`，用 10 个延迟任务测试并发上限为 3。
4. 故意让 `loadB` 的 `readConfig()` reject，分别观察 `loadA` 和 `loadB` 的调用者拿到什么。
5. 用 `for await...of` 读取一个逐条产生数据的异步迭代器，并在第二条后 `break`，观察清理逻辑是否执行。

## 在 Pi 中继续观察

在 `packages/coding-agent/src/core/agent-session.ts` 中搜索 `async` 和 `await`，选择 `prompt()` 或 `_startRun()`，画出“等待模型、等待工具、等待队列”的顺序。第 43 章会把这些异步步骤还原成完整 Agent Loop。

下一章：[第 17 章 错误、类型与边界校验](17-js-errors-types.md)。
