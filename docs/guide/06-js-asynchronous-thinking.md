---
title: "第 6 章 JavaScript 异步思维入门"
description: "很多 Node.js 代码读起来像普通 JavaScript，但执行顺序完全不同。本章不追求讲完事件循环源码，只建立三个能用于后续所有章节的判断：同步代码先执行，异步回调稍后执行；`await` 暂停的是当前 `async` 函数，…"
---

# 第 6 章 JavaScript 异步思维入门

## 本章目标

很多 Node.js 代码读起来像普通 JavaScript，但执行顺序完全不同。本章不追求讲完事件循环源码，只建立三个能用于后续所有章节的判断：

1. 同步代码先执行，异步回调稍后执行。
2. `await` 暂停的是当前 `async` 函数，不会冻结整个进程。
3. 多个 Promise 是串行还是并发，取决于你什么时候创建它们。

第 5 章的假 Agent 已经出现了一个异步循环。如果你还没有真正理解“为什么 `await` 后面才拿到结果”，先读这一章，再进入第 15、16 章。

## 前置知识

读过第 4 章，能写变量、数组、对象和函数。还不需要熟悉 Node.js API。

## 关键术语

| 术语 | 本章含义 |
|---|---|
| 同步 | 当前调用栈上的代码一口气执行完 |
| 异步 | 现在开始或登记，稍后再继续执行结果处理 |
| 回调 | 交给运行时稍后调用的函数 |
| Promise | 表示一个尚未完成结果的对象 |
| `await` | 等待 Promise 完成，并暂停当前 `async` 函数 |
| microtask | Promise 回调所在的更优先队列 |
| macrotask | `setTimeout`、`setImmediate` 等所在的队列 |

## 从一个真实困惑开始

新手常写出这样的代码：

```js
let text = "";

setTimeout(() => {
  text = "模型返回了";
}, 0);

console.log(text);
```

很多人期待输出 `模型返回了`，实际输出是空字符串。原因不是 `0` 毫秒失效，而是回调不会插队到当前同步代码中间。

执行顺序是：

```mermaid
sequenceDiagram
    participant JS as 当前 JavaScript 代码
    participant Runtime as Node.js 运行时
    participant Callback as setTimeout 回调

    JS->>Runtime: 登记 0ms 定时器
    JS->>JS: console.log(text)
    Runtime->>Callback: 当前同步代码结束后调用
    Callback->>Callback: text = "模型返回了"
```

把这句话记住：**异步函数的“结果处理”不会回到当前行的下一行，而是从新的任务队列继续。**

### 0 毫秒不等于“立刻”：用取号理解队列

新手看到 `setTimeout(fn, 0)` 常以为“0 毫秒就是马上执行”。把 Node 想成一家取号办事的大厅：

- 你正在**办当前这个业务**（同步代码），办完之前不能去办下一个。
- `setTimeout(fn, 0)` 不是插队，只是给 `fn` **取了一张号**，号码是“尽快轮到”，但仍要等当前业务办完。
- Promise 的 `.then()` 拿的是**VIP 号**：当前业务一结束，先叫 VIP 号，再叫普通号。

所以示例里 `console.log(text)` 是正在办的业务，读到空字符串；赋值发生在之后叫到号的时候。`0` 只表示“不额外等待时间”，不表示“打断当前代码”。

这个模型还能解释一个反直觉现象：即使 Promise 已经完成（如 `Promise.resolve("你好")`），`.then()` 依然要排队，不会挤进当前行之间。统一用“稍后处理”的规则，是 Promise 设计上的一致性，不是性能问题。

## Promise 不是魔法值

一个 Promise 可以理解成“未来结果的收据”。拿到收据时，结果可能还没有出来。

```js
function fakeModel() {
  return Promise.resolve("你好");
}

const promise = fakeModel();
console.log(promise);

promise.then((text) => {
  console.log(text);
});

console.log("后面这行先执行");
```

输出顺序是：

```text
Promise { '你好' }
后面这行先执行
你好
```

`Promise.resolve("你好")` 让 Promise 立刻处于完成状态，但 `.then()` 回调依然要等当前同步代码结束后才执行。这是 Promise 统一的设计：成功、失败、稍后成功都用同一种“稍后处理结果”的方式。

## `async/await` 只是更好读的 Promise

下面两段代码的执行顺序一致：

```js
fetchText().then((text) => {
  console.log(text);
});
```

```js
async function main() {
  const text = await fetchText();
  console.log(text);
}
```

但第二种更容易表达连续步骤：

```js
async function answer() {
  const context = await loadContext();
  const modelOutput = await callModel(context);
  const toolResult = await runTool(modelOutput.toolCall);
  return await callModelAgain(toolResult);
}
```

这里每一步都必须等待上一步。`await` 让代码看起来像同步，却没有阻塞整个 Node 进程。

关键理解：

- `await` 只能暂停当前 `async` 函数。
- `async` 函数总是返回 Promise。
- `await` 拿到的是 Promise 完成后的值，或 Promise 拒绝时抛出的错误。

### 先分清“创建”和“等待”

串行与并发的差别，是本章最容易混的地方。记住两个动作：

- **创建 Promise**：调用 `runTool("a")`，工具开始真正干活，返回一张收据。
- **等待 Promise**：`await`，拿着收据等结果。

关键在于：**工具在“创建”时就开始跑了，不在 `await` 时开始。** 所以想并发，就要先把所有收据拿到手，再一起等：

```js
const a = runTool("a"); // 立刻开始
const b = runTool("b"); // 立刻开始
const [ra, rb] = await Promise.all([a, b]); // 一起等
```

而下面这种写法里，第二个工具要等第一个完成后才被创建，所以是串行：

```js
const ra = await runTool("a"); // 等完 a 才继续
const rb = await runTool("b"); // 这时才创建 b
```

用洗衣机类比：并发是“三台洗衣机同时开机，最后一起收衣服”；串行是“第一台洗完再开第二台”。`Promise.all` 只负责等，不负责启动——启动发生在你把 Promise 创建出来的那一刻。数组里写不写 `await`，决定的是创建时机，这就是那段“错误理解”代码真正的问题。

## 串行与并发：什么时候创建 Promise 很重要

假设有三个工具要执行。

串行写法：

```js
const first = await runTool("a");
const second = await runTool("b");
const third = await runTool("c");
```

时间线：

```text
0ms   开始 a
100ms a 完成，开始 b
200ms b 完成，开始 c
300ms c 完成
```

并发写法：

```js
const [first, second, third] = await Promise.all([
  runTool("a"),
  runTool("b"),
  runTool("c")
]);
```

时间线：

```text
0ms   同时开始 a、b、c
100ms a、b、c 陆续完成
100ms Promise.all 得到三个结果
```

区别来自一个细节：并发写法先把三个 Promise 全部创建出来，再等待它们。`await` 放在数组里面还是数组外面，含义完全不同。

```js
// 错误理解：数组里的 await 会让工具一个个执行
await Promise.all([
  await runTool("a"),
  await runTool("b")
]);
```

这个写法确实串行，因为每个 `await` 在进入 `Promise.all` 前就已经执行完了。

## Promise 队列与定时器队列

看一个小实验：

```js
console.log("1 sync");

setTimeout(() => {
  console.log("2 timeout");
}, 0);

Promise.resolve().then(() => {
  console.log("3 promise");
});

console.log("4 sync");
```

输出顺序：

```text
1 sync
4 sync
3 promise
2 timeout
```

为什么 Promise 回调排在定时器前面？因为 Node 会先清空 microtask 队列，再进入下一轮任务。第 20 章会展开完整事件循环；现在只需记住：

```mermaid
flowchart LR
    Sync["同步代码"] --> Micro["Promise / queueMicrotask"]
    Micro --> Timer["setTimeout / setImmediate 等任务"]
    Timer --> More["等待中的 I/O 完成"]
```

## 错误也会被等待

Promise 的失败不是普通 `try/catch` 立刻捕获的，除非你使用 `await` 或 `.catch()`。

```js
function failLater() {
  return Promise.reject(new Error("工具执行失败"));
}

async function main() {
  try {
    await failLater();
  } catch (error) {
    console.log(error.message);
  }
}
```

这里 `catch` 能拿到错误，因为 `await` 把 Promise 的拒绝转换成了当前函数里的异常。

如果只写：

```js
failLater();
console.log("继续执行");
```

程序不会因为 Promise 拒绝在这里停止。后面可能输出未处理的拒绝错误，这就是 Agent 系统里常见的“进程还在跑，但结果已经失败”。

## Agent 代码里最常见的四种异步结构

### 1. 请求模型

```js
const assistantMessage = await streamModel(messages, tools);
```

等待 Provider 返回完整消息或流式事件结束。

### 2. 执行工具

```js
const result = await tool.execute(args);
```

工具可能读写文件、请求网络、启动子进程，所以必须等待结果。

### 3. 广播事件

```js
emit({ type: "tool_execution_start", toolCallId });
```

事件广播通常不等待 UI 处理完成。UI 可能异步渲染，但 Agent 继续前进。

### 4. 取消任务

```js
await runWithAbort((signal) => provider.stream(messages, { signal }));
```

取消信号需要在创建请求时传进去，而不是请求完成后再通知。

## 实验：亲手观察顺序

把下面代码保存为 `async-order.js` 并运行：

```js
const delay = (ms, label) =>
  new Promise((resolve) => {
    setTimeout(() => {
      console.log(label);
      resolve(label);
    }, ms);
  });

async function serial() {
  console.log("serial start");
  const a = await delay(100, "serial a");
  const b = await delay(100, "serial b");
  console.log("serial done", a, b);
}

async function parallel() {
  console.log("parallel start");
  const values = await Promise.all([
    delay(100, "parallel a"),
    delay(100, "parallel b")
  ]);
  console.log("parallel done", values.join(","));
}

await serial();
await parallel();
```

先预测输出，再运行。重点不是记住具体文字，而是确认 `serial a` 和 `serial b` 相隔约 100ms，两个 `parallel` 几乎同时出现。

## 自测

1. 为什么 `setTimeout(fn, 0)` 的回调不在当前行之后立刻执行？
2. `await runTool("a")` 暂停的是整个 Node 进程还是当前 `async` 函数？
3. 下面两段代码哪个并发？为什么？

   ```js
   await Promise.all([runTool("a"), runTool("b")]);
   await Promise.all([await runTool("a"), await runTool("b")]);
   ```

4. 为什么 Promise 拒绝必须用 `await` 或 `.catch()` 处理？
5. 在 Agent Loop 中，哪些步骤适合并发，哪些步骤通常必须串行？

6. `Promise.all([await f(), await g()])` 为什么是串行？怎么写才是并发？
7. 为什么说“工具在创建 Promise 时就开始执行”，而不是在 `await` 时？
### 参考答案

::: details 第 1 题 · 定时器回调何时执行
`setTimeout(fn, 0)` 只是把回调登记进定时器队列，`0` 表示“尽快”，不是“立即插队”。当前调用栈上的同步代码必须先跑完，微任务队列也要先清空，事件循环进入 timers 阶段时才取出这个回调。所以 `console.log(text)` 先执行、读到空字符串，赋值发生在之后。
:::

::: details 第 2 题 · await 暂停的范围
暂停的只是当前 `async` 函数。`await` 让这个函数让出控制权，把后续代码排进微任务，其他同步代码、其他任务的回调照常运行，Node 进程并没有被冻结。`async` 函数总是返回 Promise，`await` 拿到的是完成值；Promise 拒绝时，它会在当前函数内抛出异常。
:::

::: details 第 3 题 · 并发与串行的写法差别
第一段并发，第二段串行。关键不在 `Promise.all`，而在 Promise 什么时候被创建：第一段的数组字面量先调用两次 `runTool`，两个 Promise 都已开始，再交给 `Promise.all` 一起等待；第二段在构造数组时就逐个 `await`，第二个工具要等第一个完成才启动。
:::

::: details 第 4 题 · 未处理的 Promise 拒绝
Promise 的失败不会在当前同步栈上抛出，必须有人接收。只用 `await` 或 `.catch()` 才能把拒绝转换成可捕获的异常；两者都没有时，拒绝变成 unhandled rejection，程序继续往下跑，但那次操作其实已经失败，这正是 Agent 里“进程还在跑、结果已经失败”的来源。
:::

::: details 第 5 题 · Agent 中的并发与串行
适合并发的是彼此没有数据依赖的步骤：同一条 assistant 消息里的多个 Tool Call、多个独立文件读取或网络请求，用 `Promise.all` 一次创建再等待。必须串行的是有依赖的链路：请求模型 → 拿到 `toolCall` → 执行工具 → 把结果回填后再请求模型。注意 `Promise.all` 的结果按数组顺序返回，与完成顺序无关。
:::

::: details 第 6 题 · 创建时机决定串行还是并发

`await` 写在数组里面时，JS 会先求值 `await f()`，等它完成，再求值 `await g()`，两个 Promise 不是同时创建的。等数组构造完再交给 `Promise.all` 时，两个工具早就跑完了，`Promise.all` 只是在等两张已完成的收据。

并发写法是 `await Promise.all([f(), g()])`：先同步调用 `f()` 和 `g()`，两个工具立刻开始，再把两个 Promise 一起交给 `Promise.all` 等待。判断口诀：`await` 在数组外 → 并发；`await` 在数组里每个元素上 → 串行。

:::

::: details 第 7 题 · 创建即启动

`runTool("a")` 一被调用就执行函数体（可能发网络请求、读文件、起子进程），返回的是一个表示“进行中或已完成结果”的 Promise。`await` 只是暂停当前 async 函数、等待这个结果，不负责启动任何东西。

这个认识有两个实际用处：一是想并发就先创建全部 Promise；二是取消必须在创建时把 `signal` 传进去（`provider.stream(messages, { signal })`），请求完成后再通知已经晚了。第 28 章的 AbortSignal 会展开这一点。

:::

## 下一章

第 10 章会正式进入 JavaScript 运行模型，解释调用栈、任务队列和 Node 的事件循环。那时你会知道本章的 Promise 队列为什么排在定时器前面。
