---
title: "第 10 章 JavaScript 运行模型"
description: "理解 JavaScript 代码是如何被执行的：调用栈、堆、事件循环、任务队列和微任务。学完后，你能解释为什么一段看似顺序的代码会输出不同的顺序，也能看懂 Agent 项目中大量异步事件的执行方式。"
---

# 第 10 章 JavaScript 运行模型

## 本章目标

理解 JavaScript 代码是如何被执行的：调用栈、堆、事件循环、任务队列和微任务。学完后，你能解释为什么一段看似顺序的代码会输出不同的顺序，也能看懂 Agent 项目中大量异步事件的执行方式。

## 前置知识

- 会声明变量、写函数、打印日志。
- 知道 `console.log` 会输出到终端。

## 关键术语

| 术语 | 含义 |
|---|---|
| 引擎 | 执行 JavaScript 的程序，例如 V8 |
| 运行时 | 引擎 + 宿主能力。Node.js 提供文件、网络、进程等 API |
| 调用栈 | 当前正在执行的函数调用链 |
| 堆 | 存放对象等动态分配数据的内存区域 |
| 任务队列 | 等待执行的回调队列 |
| 微任务 | 当前任务结束后、下一个任务开始前优先执行的小任务 |
| 事件循环 | 不断取任务、执行、清空微任务的循环 |

## JavaScript 是单线程执行，但不是只有一个线程

JavaScript 代码本身通常在一个主线程上执行，同一时刻只运行一个函数。但 Node.js 进程内部还有：

- libuv 线程池，用于文件、DNS、加密等操作。
- 操作系统网络事件通知。
- Worker Threads，用于真正的并行计算。
- 子进程，用于隔离运行。

所以“单线程”指的是你的 JavaScript 回调不会同时修改同一个调用栈，不表示整个进程只有一个线程。

## 调用栈

函数调用会压入栈，返回时弹出：

```js
function a() {
  b();
}

function b() {
  console.log("inside b");
}

a();
```

执行顺序是：

```mermaid
flowchart TD
    Main["main"] --> A["调用 a()"]
    A --> B["调用 b()"]
    B --> Log["console.log('inside b')"]
    Log --> BReturn["b 返回"]
    BReturn --> AReturn["a 返回"]
```

如果 `b()` 里发生错误，调用栈会告诉你错误经过哪些函数。读报错时先看最上面的位置，再看调用链。

## 同步代码会阻塞

```js
function busyWait(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // 空转
  }
}

console.log("before");
busyWait(2000);
console.log("after");
```

这两秒内，事件循环无法处理任何其他回调。对于 CLI 短暂启动可以接受，对于服务器就是灾难：一个请求的同步计算会卡住所有请求。

Agent 项目中的工具执行、文件读取、网络请求都尽量异步，就是为了不阻塞事件循环。但如果你写了一个巨大的同步 JSON 解析或循环，仍然会卡住整个界面。

## 任务与微任务

先看一个经典例子：

```js
console.log("1");

setTimeout(() => {
  console.log("2");
}, 0);

Promise.resolve().then(() => {
  console.log("3");
});

console.log("4");
```

输出是：

```text
1
4
3
2
```

原因：

1. 同步代码先执行，打印 `1` 和 `4`。
2. 当前调用栈清空后，先执行微任务队列，打印 `3`。
3. 然后事件循环进入下一个阶段，执行定时器回调，打印 `2`。

`Promise.then`、`queueMicrotask`、`await` 后面的代码都属于微任务范围。

## `await` 到底做了什么

```js
async function run() {
  console.log("A");
  await Promise.resolve();
  console.log("B");
}

console.log("start");
run();
console.log("end");
```

输出：

```text
start
A
end
B
```

`await` 会暂停当前 `async` 函数，把后面的代码放入微任务队列，但不会阻塞整个线程。外层同步代码继续执行。

不要把 `await` 理解成“线程停下来等”。更准确地说：当前函数让出控制权，等 Promise 完成后再恢复。

## 时间顺序比“写了 await”更重要

```js
async function task(name) {
  console.log(`${name}: start`);
  await new Promise((resolve) => setTimeout(resolve, 100));
  console.log(`${name}: end`);
}

task("slow");
task("fast");
console.log("main");
```

输出：

```text
slow: start
fast: start
main
slow: end
fast: end
```

两个任务几乎同时开始，谁先完成取决于定时器。不要依赖“调用顺序等于完成顺序”。

在 Agent 中，多个工具可能并行执行，`tool_execution_end` 会按实际完成顺序发出。需要稳定顺序时，必须显式排序或按源顺序重组。

## 微任务饥饿

如果一个微任务不断产生新的微任务，事件循环会一直清空微任务队列，无法处理定时器和 I/O：

```js
function loop() {
  Promise.resolve().then(loop);
}
loop();
```

这会饿死事件循环。递归 `await` 某些立即完成的 Promise 时也要注意。

## Node 的事件循环阶段

简化理解：

```mermaid
flowchart TD
    Timers["timers<br/>setTimeout / setInterval"] --> Pending["pending<br/>系统回调"]
    Pending --> Poll["poll<br/>等待 I/O，执行 I/O 回调"]
    Poll --> Check["check<br/>setImmediate"]
    Check --> Close["close<br/>close 事件"]
    Close --> Next["下一轮事件循环"]
    Next --> Timers
    Micro["每个阶段之间清空微任务"] -.-> Timers
    Micro -.-> Pending
    Micro -.-> Poll
    Micro -.-> Check
    Micro -.-> Close
```

每个阶段之间会清空微任务。实际实现更复杂，但初学者先掌握：

- 同步代码先跑完。
- 微任务优先于下一轮定时器。
- `setTimeout(fn, 0)` 不是“立即执行”。
- `setImmediate` 在 poll 阶段之后执行。

## 事件循环与 Agent

Pi 的 Agent 运行不是一个大循环卡住线程，而是：

```mermaid
sequenceDiagram
    participant S as AgentSession
    participant L as Agent Loop
    participant P as Provider
    participant T as Tool
    participant U as TUI
    S->>L: 启动 run
    L->>P: 发起模型请求
    loop 流式响应
        P-->>L: text / toolCall 事件
        L-->>U: AgentEvent
    end
    L->>T: 执行工具
    T-->>L: toolResult
    L->>P: 带上工具结果再次请求
    P-->>L: 最终文本或更多工具调用
    L-->>S: run 结束事件
```

每一步都通过 Promise 和事件推进。这样 TUI 可以在模型生成文本时持续刷新，用户也可以在中途取消。

如果某个工具阻塞了事件循环，TUI 会卡住，取消信号也无法及时处理。因此工具实现要尽量使用异步 I/O，长计算要放进 Worker 或子进程。

## 一个可运行的顺序实验

创建 `/tmp/order.mjs`：

```js
console.log("script start");

setTimeout(() => console.log("timeout"), 0);

queueMicrotask(() => console.log("microtask"));

Promise.resolve()
  .then(() => console.log("promise 1"))
  .then(() => console.log("promise 2"));

(async () => {
  console.log("async start");
  await null;
  console.log("async after await");
})();

console.log("script end");
```

先自己写出预期，再运行：

```bash
node /tmp/order.mjs
```

尝试删掉 `await null` 或把 `setTimeout` 改成 `setImmediate`，观察变化。

## 常见误区

- “异步就是多线程”：不一定。Promise 回调仍在主线程执行。
- “`await` 会阻塞所有代码”：只暂停当前 async 函数。
- “`setTimeout(0)` 会马上执行”：它要等当前任务和微任务清空。
- “回调顺序等于调用顺序”：并发任务的完成顺序可能不同。
- “Promise 创建了就一定异步执行 executor”：`new Promise` 的 executor 是同步运行的。

## 自测

1. 调用栈和堆分别存放什么？
2. 为什么 `Promise.then` 比 `setTimeout(0)` 先执行？
3. `await` 后面代码什么时候恢复？
4. 什么情况下事件循环会被饿死？
5. 为什么服务器里不能写长时间同步循环？
6. Agent 的流式输出为什么需要事件循环保持畅通？

### 参考答案

::: details 第 1 题 · 调用栈与堆的分工
调用栈保存当前正在执行的函数调用帧，包括参数、局部变量和返回位置，函数返回时对应帧弹出，它决定“现在执行到哪”。堆存放对象、数组、闭包环境等动态分配的数据，变量里保存的是指向堆的引用。读报错时，栈给你调用链，堆里的对象决定数据能活多久。
:::

::: details 第 2 题 · 微任务优先于定时器
`Promise.then` 的回调进入微任务队列，`setTimeout` 的回调属于 timers 阶段的任务队列。当前同步代码清空后，引擎先把微任务队列全部执行完，才进入下一轮事件循环的各个阶段。因此输出是 `1`、`4`、`3`、`2`，`setTimeout(fn, 0)` 并不等于立即执行。
:::

::: details 第 3 题 · await 恢复的时机
Promise 完成后，`await` 之后的代码被排进微任务队列，在当前同步代码跑完、下一个宏任务开始之前恢复执行。示例里 `run()` 先打印 `A` 并让出，外层继续打印 `end`，之后才轮到 `B`。所以 `await` 是“当前函数让出控制权再恢复”，不是“线程停下来等”。
:::

::: details 第 4 题 · 微任务饥饿
微任务不断产生新的微任务时就会饿死事件循环，例如 `Promise.resolve().then(loop)` 递归，或递归 `await` 一个立即完成的 Promise。引擎会一直清空微任务队列，timers、poll、check 阶段都轮不到，`setTimeout` 和 I/O 回调被无限推迟，界面和网络都像卡死。
:::

::: details 第 5 题 · 同步阻塞的代价
JavaScript 只有一个主线程。`busyWait` 这类同步循环执行期间，调用栈被占满，事件循环无法处理任何其他回调，服务器上所有请求只能排队等待，一个请求的计算就拖住全部请求。所以文件、网络、工具执行要用异步 I/O，真正耗时的计算放进 Worker Threads 或子进程。
:::

::: details 第 6 题 · 流式输出与事件循环
流式响应是一段段事件：Provider 每产生一块 `text` 或 `toolCall`，Agent Loop 就发一次 `AgentEvent`，TUI 渲染并检查取消信号。这些推进都依赖微任务和事件回调。若某一步同步阻塞，TUI 无法刷新，用户看到的输出会停住，取消信号也无法及时处理，run 看起来像挂死。
:::

## 下一章

[第 11 章 值、对象与 JSON](11-js-values-json.md) 会解释引用、复制和序列化。Agent 的消息、工具参数和 Session 文件都依赖这些基础。
