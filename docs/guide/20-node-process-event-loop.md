---
title: "第 20 章 Node 进程与事件循环"
description: "理解 Node.js 进程、事件循环、宏任务、微任务、`process.nextTick`、I/O 回调和退出条件。学完后，你能解释为什么一个 `await` 之后的日志会晚于同步日志，也能判断服务为什么没有退出。"
---

# 第 20 章 Node 进程与事件循环

## 本章目标

理解 Node.js 进程、事件循环、宏任务、微任务、`process.nextTick`、I/O 回调和退出条件。学完后，你能解释为什么一个 `await` 之后的日志会晚于同步日志，也能判断服务为什么没有退出。

## 前置知识

- 读完第 10 章，知道调用栈和微任务队列。
- 会写 `async` 函数并使用 `await`。
- 能在终端运行 `node 文件名.mjs`。

## 关键术语

| 术语 | 含义 |
|---|---|
| 进程 | 操作系统分配内存和权限的独立运行实例 |
| libuv | Node 用来处理异步 I/O、线程池和事件循环的底层库 |
| 回调队列 | 等待事件循环取出来执行的函数队列 |
| 微任务 | 当前回调结束后优先清空的 Promise / `queueMicrotask` 任务 |
| `nextTick` | Node 在微任务之前安排的一类高优先级回调队列 |
| ref | 让事件循环保持存活的一项资源引用，例如定时器或打开的 socket |

### 把事件循环想成只有一个厨师的餐厅

Node 主线程像餐厅里**唯一一位厨师**：他一次只能炒一道菜（同步代码跑在调用栈上），但可以通过后厨帮工（libuv 线程池）和网络订餐系统处理慢活。

| 你写的代码 | 属于哪张单 | 什么时候轮到 |
|---|---|---|
| 普通同步语句 | 手上的菜 | 立刻，打断不了 |
| `process.nextTick(cb)` | 最高优先级插队单 | 当前操作结束后马上清空 |
| `Promise.then(cb)` | 微任务单 | nextTick 之后、下一个宏任务之前 |
| `setTimeout(cb, 0)` | timers 阶段单 | 定时器到期后 |
| `setImmediate(cb)` | check 阶段单 | poll 阶段之后 |
| 文件 / 网络回调 | poll 阶段单 | I/O 完成时 |

所以一个 `while(true)` 会让厨师永远停在手上那道菜，网络回调、定时器一律进不来；这不是多线程语言里“另一个线程会接手”的场景。

## Node 不是“多线程 JavaScript”

一个 Node 进程通常只有一个 JavaScript 主线程：

```mermaid
flowchart TD
    Stack["JavaScript 调用栈"] --> Loop["事件循环从队列取回调"]
    Loop --> Libuv["libuv 负责文件 / 网络 / 定时器 / 线程池"]
    Libuv --> Ready["完成结果进入回调队列"]
    Ready --> Loop
```

耗时的 JavaScript 计算会阻塞主线程。文件读写和网络 I/O 由运行时交给操作系统或线程池，完成后再把回调放回队列。

```js
console.log("A");

setTimeout(() => {
  console.log("C");
}, 0);

Promise.resolve().then(() => {
  console.log("B");
});

console.log("D");
```

输出：

```text
A
D
B
C
```

同步代码先执行完，然后处理微任务，再进入定时器阶段。

## 调用栈与任务队列

函数调用会压入调用栈：

```js
function a() {
  b();
}

function b() {
  console.log("inside");
}

a();
```

只有调用栈为空时，事件循环才能处理下一个回调。一段死循环会让进程无法处理定时器、网络请求或用户输入。

```js
while (true) {
  // 主线程被占满，其他回调没有机会运行
}
```

## 事件循环的主要阶段

简化后的顺序：

1. `timers`：执行到期的 `setTimeout`、`setInterval`。
2. `pending callbacks`：某些延迟的系统回调。
3. `idle/prepare`：内部准备。
4. `poll`：等待并处理 I/O 事件。
5. `check`：执行 `setImmediate`。
6. `close callbacks`：处理关闭事件。

每个阶段执行回调之间，Node 会清空微任务队列。

## 宏任务与微任务

常见宏任务：

- `setTimeout`
- `setInterval`
- `setImmediate`
- I/O 回调
- `MessageChannel` 消息

常见微任务：

- Promise 的 `.then`、`.catch`、`.finally`
- `queueMicrotask`
- `async/await` 恢复

```js
setTimeout(() => {
  console.log("timeout");
}, 0);

queueMicrotask(() => {
  console.log("microtask");
});

console.log("sync");
```

输出：

```text
sync
microtask
timeout
```

## `process.nextTick` 优先级更高

```js
Promise.resolve().then(() => {
  console.log("promise");
});

process.nextTick(() => {
  console.log("nextTick");
});
```

输出：

```text
nextTick
promise
```

`process.nextTick` 队列会在当前操作结束后、Promise 微任务之前清空。递归调用 `process.nextTick` 可以饿死事件循环，和无限微任务一样危险。

## `setTimeout(0)` 与 `setImmediate`

在顶层代码中，两者顺序可能受进程启动状态影响：

```js
setTimeout(() => console.log("timeout"), 0);
setImmediate(() => console.log("immediate"));
```

不要依赖固定顺序。在 I/O 回调内部，`setImmediate` 通常先于 `setTimeout(0)`：

```js
import { readFile } from "node:fs";

readFile("package.json", () => {
  setTimeout(() => console.log("timeout"), 0);
  setImmediate(() => console.log("immediate"));
});
```

## 微任务饥饿

```js
function schedule() {
  Promise.resolve().then(schedule);
}

schedule();
```

这会不断产生新的微任务，定时器和 I/O 得不到执行。长时间运行的任务应该拆分，或者在批次之间让出控制权。

Agent Loop 中每一步模型或工具完成都会回到事件循环，因此可以在流式输出期间继续接收取消、事件和其他回调。但如果某个工具同步处理一个巨大的字符串，仍会阻塞 UI。

## 事件循环与 `await`

```js
async function run() {
  console.log("run:start");
  await Promise.resolve();
  console.log("run:after");
}

run();
console.log("outside");
```

输出：

```text
run:start
outside
run:after
```

`await` 后面的代码进入微任务。异步函数不会创建一个“后台线程”，它只是把后续执行登记到稍后恢复。

## 进程何时退出

Node 在以下条件满足时退出：

- 调用栈为空。
- 没有待处理的定时器、I/O、监听器或子进程等活跃句柄。
- 没有显式保持进程存活的工作。

以下代码会让进程继续运行：

```js
setInterval(() => {}, 1000);
```

打开的服务器也会保持进程存活：

```js
const server = http.createServer(...);
server.listen(3000);
```

清理资源：

```js
server.close();
clearInterval(timer);
child.kill();
```

Pi 的 `dispose()`、`abort()` 和关闭流程都在处理这类资源生命周期。忘记关闭监听器会让进程无法退出，或让测试互相污染。

## `process` 对象的常用属性

```js
console.log(process.pid);
console.log(process.platform);
console.log(process.version);
console.log(process.cwd());
console.log(process.argv);
console.log(process.env.NODE_ENV);
```

退出码：

```js
process.exitCode = 1;
```

优先设置 `exitCode`，让当前工作自然收尾。直接 `process.exit()` 会立即终止进程，可能跳过 `finally`、文件 flush 和事件清理。

## 实验：观察顺序

创建 `/tmp/event-loop.mjs`：

```js
console.log("1: sync");

setTimeout(() => console.log("5: timeout"), 0);
setImmediate(() => console.log("6: immediate"));

queueMicrotask(() => console.log("3: microtask"));

Promise.resolve().then(() => console.log("4: promise"));

process.nextTick(() => console.log("2: nextTick"));
```

运行：

```bash
node /tmp/event-loop.mjs
```

多次运行，理解为什么定时器与 `setImmediate` 的精确顺序不应被业务依赖。

### 判断执行顺序的三条规则

1. **同步代码全部先跑完**，包括 `console.log`。
2. 每个宏任务之间，先清空 `nextTick` 队列，再清空 Promise 微任务队列；微任务里继续追加的微任务也会被清空。
3. `setTimeout(fn, 0)` 与 `setImmediate(fn)` 的先后**不应被依赖**：首次进入事件循环时受进程启动耗时影响，稳定之后通常 `setImmediate` 更早。

把这段代码写在纸上手动排一次序，比背阶段名更有效：

```js
console.log(1);
Promise.resolve().then(() => console.log(2));
process.nextTick(() => console.log(3));
setTimeout(() => console.log(4), 0);
setImmediate(() => console.log(5));
console.log(6);
// 稳定输出：1, 6, 3, 2，然后 4 与 5 的顺序视环境而定
```

## 自测

1. Node 的主线程被死循环占用时，网络回调还能执行吗？
2. `process.nextTick` 与 Promise 微任务哪个先执行？
3. 为什么 `setTimeout(0)` 和 `setImmediate` 的顺序不应被依赖？
4. Node 进程为什么可能迟迟不退出？
5. `process.exit()` 与设置 `process.exitCode` 有什么区别？
6. 为什么 Promise 微任务可能让 I/O 回调“饥饿”？
7. `process.exit()` 与设置 `process.exitCode` 对未完成任务的影响有何不同？


### 参考答案

::: details 第 1 题 · 主线程阻塞
不能。事件循环只有在调用栈为空时才能取下一个回调；死循环占满主线程，libuv 即使已经完成 I/O 并把结果放进队列，JavaScript 回调也没有机会运行，定时器同样被推迟。

所以耗时计算要拆分，或在批次之间让出控制权（`await`、`setImmediate`）。Agent Loop 在等待模型时能处理取消，靠的正是把控制权交回事件循环。
:::

::: details 第 2 题 · nextTick 的优先级
`process.nextTick` 先执行。它在当前操作结束后、Promise 微任务之前清空队列，所以示例输出先是 `nextTick`，再是 `promise`。

两个队列都在当前宏任务之后、下一个阶段之前清空。递归调用 `process.nextTick`（或不断产生微任务）会饿死事件循环，定时器和 I/O 永远轮不到。
:::

::: details 第 3 题 · 定时器顺序不确定
顶层代码里 `setTimeout(0)` 与 `setImmediate` 的先后受进程启动状态和当前事件循环阶段影响，没有稳定保证；在 I/O 回调内部，`setImmediate` 通常先于 `setTimeout(0)`，因为 check 阶段紧跟 poll 阶段。

依赖固定顺序的代码会在不同负载或机器上翻转。需要顺序就显式嵌套，或用 Promise 串起来，而不是比较两个定时器谁先跑。
:::

::: details 第 4 题 · 进程不退出的原因
调用栈为空并不等于可以退出：未清除的 `setInterval`、打开的 server 或 socket、子进程、事件监听器、未完成的 I/O 都是活跃句柄（ref），会让事件循环继续等待。

清理方式：`clearInterval(timer)`、`server.close()`、`child.kill()`，以及移除监听器。Pi 的 `dispose()`、`abort()` 和关闭流程就是在处理这些资源；忘记清理会让进程挂着，或让测试互相污染。
:::

::: details 第 5 题 · exit 与 exitCode
`process.exitCode = 1` 只设置退出码，让当前工作自然收尾，事件循环按正常条件退出，`finally`、文件 flush 和事件清理都有机会执行。

`process.exit()` 立即终止进程，可能跳过 `finally`、缓冲写入和清理逻辑。因此优先设置 `exitCode`，只有必须强制结束时才直接 `exit()`。
:::

::: details 第 6 题 · 微任务会一直插队

Node 会在回到事件循环下一阶段之前，**清空整个微任务队列**。如果某个微任务又往队列里追加微任务（例如递归 `Promise.resolve().then(...)`），这个清空动作就永远做不完，poll 阶段的 I/O 回调得不到执行机会，表现为“服务器像卡死但 CPU 满负荷”。

修复方式是把后续工作切成宏任务：`setImmediate(() => ...)` 或 `setTimeout(() => ..., 0)`，让事件循环有机会先处理 I/O。

:::

::: details 第 7 题 · 立即退出 vs 自然退出

`process.exit()` 立刻终止进程，未完成的异步写文件、未 flush 的日志、未关闭的 socket 都可能被截断——它适合无法恢复的致命错误。

`process.exitCode = 1` 只是设置最终退出码，不打断当前任务；事件循环排空后进程自然退出，挂起的工作有机会完成。普通脚本和命令优先用 `exitCode`，CLI 在解析完参数后再决定退出码。

:::
## 练习

1. 在实验脚本中加入一个未清除的 `setInterval`，观察进程为什么不退出，再用 `clearInterval` 修复。
2. 把 `process.nextTick` 和 `Promise.then` 各嵌套两层，预测输出顺序后运行。
3. 写一个同步阻塞 1 秒的循环，同时启动一个 `setTimeout`，观察定时器回调被推迟。
4. 用 `process.on("SIGINT", ...)` 捕获 Ctrl+C，打印一条消息后再退出。
5. 解释“Node 是单线程”和“Node 进程里仍然有线程池”为什么不矛盾。

## 在 Pi 中继续观察

阅读 `packages/coding-agent/src/main.ts` 的 `runAuthLoginCommand()`，观察它如何注册 `SIGINT` 监听器、在 `finally` 中移除监听器，并使用 `AbortSignal.timeout()`。这是进程生命周期、事件和取消机制的组合。

下一章：[第 21 章 argv、环境变量与工作目录](21-node-argv-env-cwd.md)。
