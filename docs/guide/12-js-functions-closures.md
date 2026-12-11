---
title: "第 12 章 函数、作用域与闭包"
description: "掌握函数是一等值、作用域链、闭包、回调和高阶函数。Pi 的扩展、事件订阅、工具执行和异步回调大量使用这些概念。"
---

# 第 12 章 函数、作用域与闭包

## 本章目标

掌握函数是一等值、作用域链、闭包、回调和高阶函数。Pi 的扩展、事件订阅、工具执行和异步回调大量使用这些概念。

## 前置知识

- 会声明变量、对象和数组。
- 见过函数参数和 `return`。
- 知道 `console.log` 能打印函数和对象。

## 关键术语

| 术语 | 含义 |
|---|---|
| 作用域 | 一个变量名在代码中能被访问的范围 |
| 词法环境 | 函数定义时所在的那组变量绑定 |
| 闭包 | 函数加上它仍能访问的词法环境 |
| 回调 | 作为参数传入、稍后由别人调用的函数 |
| 高阶函数 | 接收函数或返回函数的函数 |
| 取消订阅 | 移除事件监听器，避免旧回调继续运行和占用内存 |

## 函数声明与函数表达式

```js
function add(a, b) {
  return a + b;
}

const subtract = function (a, b) {
  return a - b;
};

const multiply = (a, b) => a * b;
```

函数声明会提升：

```js
console.log(add(1, 2)); // 3

function add(a, b) {
  return a + b;
}
```

函数表达式和箭头函数不会以同样方式提升。不要在声明前调用它们。

## 函数是一等值

函数可以赋给变量、作为参数、作为返回值：

```js
function greet(name) {
  return `Hello, ${name}`;
}

function run(fn, value) {
  return fn(value);
}

console.log(run(greet, "Pi"));
```

Pi 的工具定义本质上是把函数放进对象：

```js
const tool = {
  name: "echo",
  async execute(id, params) {
    return {
      content: [{ type: "text", text: params.text }],
      details: {},
    };
  },
};
```

## 回调
### 用遥控器理解回调

回调就是“你先把函数交给别人，别人在合适的时候替你按按钮”。

```js
setTimeout(() => console.log("later"), 100);
```

你写好了按钮动作（打印 `later`），把它交给 `setTimeout`；调用立刻结束，100 毫秒后由运行时按这个按钮。你既不决定按下时刻，也不保证只按一次——那是接收方的责任。

读回调代码时固定问五个问题：谁调用？什么时候？调用几次？同步还是异步？出错传到哪里？`session.subscribe(...)` 还要多加一个：谁负责取消订阅？

| 场景 | 你交出去的函数 | 谁按按钮 | 通常调用次数 |
|---|---|---|---|
| `setTimeout(fn, ms)` | `fn` | 定时器 | 一次 |
| `session.subscribe(fn)` | `fn` | 事件系统 | 每次事件 |
| `messages.map(fn)` | `fn` | `map` | 每个元素一次 |
| `beforeToolCall(fn)` | `fn` | 工具执行钩子 | 每次工具调用前 |


回调是“稍后调用的函数”：

```js
setTimeout(() => {
  console.log("later");
}, 100);
```

事件监听也是回调：

```js
session.subscribe((event) => {
  if (event.type === "agent_end") {
    console.log("run ended");
  }
});
```

回调的关键问题：

- 它什么时候被调用？
- 调用几次？
- 是否异步？
- 错误会传到哪里？
- 谁负责取消订阅？

读源码时看到 `onXxx`、`subscribe`、`handler`、`listener`，都要问这几个问题。

## 作用域

```js
const globalValue = "global";

function outer() {
  const outerValue = "outer";

  function inner() {
    const innerValue = "inner";
    console.log(globalValue, outerValue, innerValue);
  }

  inner();
}

outer();
```

内层函数可以访问外层变量，外层不能访问内层变量。查找变量时沿作用域链向外找。

```mermaid
flowchart TD
    Inner["inner 函数作用域<br/>innerValue"] --> Outer["outer 函数作用域<br/>outerValue"]
    Outer --> Global["全局作用域<br/>globalValue"]
    Lookup["变量查找方向"] -.-> Inner
```

### 闭包在 Pi 里出现的三个地方

闭包不是考试概念，在 Agent 项目里到处都是：

1. **事件订阅**：`session.subscribe((event) => console.log(config.label))`。回调里用到了外层的 `config`，即使 `subscribe` 返回后、事件在几秒后才到达，这个 `config` 依然能被访问。
2. **工具对象**：`tool.execute(id, params)` 方法内部引用外层定义的 `cwd` 或 `client`，工具可能在任何时刻被调用，外层的绑定一直被保留。
3. **钩子包装**：`withLogging(fn)` 返回的 async 函数记住了原来的 `fn`，调用新函数时还能调用到它。

共同规律：**函数被带到别处执行，但仍带着它出生时所在环境的钥匙。** 这也是为什么取消订阅很重要：只要监听器还在，它捕获的外层变量就不能被回收。

## 闭包

闭包是函数与其词法环境的组合：

```js
function createCounter() {
  let count = 0;

  return function () {
    count += 1;
    return count;
  };
}

const next = createCounter();
console.log(next()); // 1
console.log(next()); // 2
```

`createCounter` 已经返回，但返回的函数仍然记得 `count`。这就是闭包。

不要把它理解成“函数里藏了一个数值”。更准确的画面是：变量 `count` 属于 `createCounter` 创建的那次调用环境，返回的函数一直保留着对那个环境的引用。

```mermaid
flowchart LR
    Call["调用 createCounter()"] --> Env["词法环境<br/>count = 0"]
    Env --> Fn["返回的函数"]
    Fn -->|"第一次调用"| First["读取 0，写回 1"]
    Fn -->|"第二次调用"| Second["读取 1，写回 2"]
    First -.->|"修改的是同一个 count"| Env
    Second -.-> Env
```

逐步走一遍：

| 步骤 | 正在发生什么 | `count` 的值 | `next()` 返回 |
|---|---|---|---|
| 1 | 调用 `createCounter()` | `0` | 尚未调用 |
| 2 | 返回内部函数 | `0` | 尚未调用 |
| 3 | 第一次调用 `next()` | `1` | `1` |
| 4 | 第二次调用 `next()` | `2` | `2` |

闭包保存的是绑定，不是创建时的快照。所以多次调用会看到并修改同一个 `count`。

闭包常用于：

- 保存私有状态。
- 绑定配置。
- 事件处理器记住上下文。
- 工厂函数创建相似对象。

## 闭包捕获的是变量，不是快照

```js
function createFunctions() {
  const result = [];
  for (let i = 0; i < 3; i++) {
    result.push(() => i);
  }
  return result;
}

console.log(createFunctions().map((fn) => fn())); // [0, 1, 2]
```

`let` 在每次循环创建新的绑定。如果把 `let` 改成 `var`，结果会变成 `[3, 3, 3]`，因为所有函数共享同一个变量。

## 闭包与内存

闭包会让被捕获的变量在函数存活期间保留：

```js
import { EventEmitter } from "node:events";

function attach(emitter, hugeData) {
  const handler = () => {
    console.log(hugeData.length);
  };

  emitter.on("tick", handler);
  return () => emitter.off("tick", handler);
}
```

只要监听器不移除，`hugeData` 就可能一直占用内存。函数返回的 `unsubscribe` 让调用者能在任务结束时移除同一个 `handler`：

```js
const emitter = new EventEmitter();
const unsubscribe = attach(emitter, new Array(1_000_000).fill("x"));

// 不再需要时
unsubscribe();
```

注意 `off()` 必须拿到注册时的同一个函数引用，所以要把 `handler` 存起来，而不是每次重新写一个箭头函数。

Pi 的 `session.subscribe()`、工具回调和扩展事件也遵循同样的生命周期原则：订阅时保存取消函数，销毁时清理。

## 高阶函数

接收函数或返回函数的函数：

```js
function withLogging(fn) {
  return async (...args) => {
    console.log("before", args);
    const result = await fn(...args);
    console.log("after");
    return result;
  };
}
```

这是中间件、装饰器和钩子的基础。Pi 的 `beforeToolCall`、`afterToolCall` 也是钩子函数。

## 默认参数与剩余参数

```js
function createSession({ cwd = process.cwd(), tools = [] } = {}) {
  return { cwd, tools };
}

function sum(...numbers) {
  return numbers.reduce((total, value) => total + value, 0);
}
```

默认参数只在参数为 `undefined` 时生效，`null` 不会触发默认值。

## 纯函数与副作用

纯函数：

- 相同输入总是相同输出。
- 不修改外部状态。
- 不读文件、网络、时间等外部环境。

```js
function add(a, b) {
  return a + b;
}
```

有副作用的函数：

```js
function saveMessage(session, message) {
  session.messages.push(message);
  appendFileSync(session.file, JSON.stringify(message) + "\n");
}
```

真实应用不可能全是纯函数，但把计算和副作用分开会让代码更容易测试。Agent Loop 中，纯逻辑与 I/O 通常分层：决策逻辑保持可预测，文件、网络和工具执行集中在边界。

## 立即调用函数与模块初始化

```js
const config = (() => {
  return { debug: false };
})();
```

现代 ESM 中更常见的是直接写模块级初始化。不要在热路径中使用立即调用函数制造不必要的闭包。

## 柯里化与部分应用

```js
function multiply(factor) {
  return (value) => value * factor;
}

const double = multiply(2);
console.log(double(10)); // 20
```

柯里化适合配置复用，但过度使用会让调用链难读。仓库风格更偏好明确参数，而不是炫技式函数组合。

## 函数与 `this`

普通函数的 `this` 取决于调用方式，箭头函数不绑定自己的 `this`。这部分在第 18 章详细讲。初学时先记住：回调中如果需要外层 `this`，箭头函数通常更安全。

## 自测

1. 函数声明和函数表达式在提升上有什么区别？
2. 什么是闭包？举一个保存计数器的例子。
3. 为什么闭包可能导致内存泄漏？
4. `let` 和 `var` 在循环闭包中的行为为什么不同？
5. 高阶函数和回调是什么关系？
6. 为什么订阅事件后要保存取消函数？

7. 为什么说“回调由别人调用”？这对错误处理有什么影响？
8. `withLogging(fn)` 返回的箭头函数为什么写成 `(...args) =>` 并带 `await`？
### 参考答案

::: details 第 1 题 · 函数声明与表达式提升
函数声明会整体提升，函数体在代码执行前就可用，所以在声明之前调用也能正常工作。函数表达式和箭头函数只提升变量本身，赋值发生在运行到那一行时，提前调用会因未初始化而报错。读源码时看到 `const fn = () => ...`，不要假设它像 `function fn()` 一样随处可用。
:::

::: details 第 2 题 · 闭包保存计数器
闭包是函数与它定义时所在词法环境的组合。`createCounter()` 返回的内部函数一直引用那次调用创建的 `count`，所以两次调用 `next()` 依次得到 `1` 和 `2`。闭包保存的是变量绑定而不是快照，多次调用读写的是同一个 `count`；两个独立的计数器则各自拥有自己的环境。
:::

::: details 第 3 题 · 闭包与内存泄漏
闭包会让被捕获的变量在函数存活期间一直保留。`attach()` 里的 `handler` 捕获了 `hugeData`，只要 `emitter` 还持有这个监听器，大数组就无法回收。因此要返回并保存 `unsubscribe`，在任务结束时调用；`off()` 必须传入注册时的同一个 `handler` 引用，所以不能每次临时写一个新的箭头函数。
:::

::: details 第 4 题 · let 与 var 的循环绑定
`let` 在每次循环迭代创建新的绑定，三个箭头函数各自捕获当轮的 `i`，结果为 `[0, 1, 2]`。`var` 是函数级作用域，整个循环只有一个 `i`，循环结束时它已经是 `3`，三个函数读到的都是同一个变量，于是得到 `[3, 3, 3]`。差别在绑定数量，不在函数写法。
:::

::: details 第 5 题 · 高阶函数与回调
回调是作为参数传入、稍后由别人调用的函数；高阶函数是接收函数或返回函数的函数。回调就是高阶函数的输入：`run(greet, "Pi")` 里 `greet` 是回调，`run` 决定何时调用、调用几次。`withLogging` 这类返回新函数的高阶函数还会包住原函数，在前后插入日志，是中间件和钩子的基础。
:::

::: details 第 6 题 · 保存取消函数的原因
订阅时注册的 `handler` 是一个具体的函数引用，取消订阅必须拿到同一个引用才能精确移除。不保存它就只能重新写一个“看起来一样”的函数，`off()` 匹配不到，旧回调继续运行，还会通过闭包拖住它捕获的数据。Pi 的 `session.subscribe()`、工具回调和扩展事件都遵循“订阅时保存取消函数、销毁时清理”的原则。
:::

::: details 第 7 题 · 调用权在别人手里

`session.subscribe(fn)` 里你只负责定义 `fn`，何时调用、调用几次、在什么调用栈里调用，都由事件系统决定。所以回调里 `throw` 的错误不会自动回到你写 `subscribe` 的那一行，`try/catch` 必须放在回调内部或注册方提供的错误通道里。读 `onXxx`、`handler`、`listener` 时，先定位“谁持有这个函数引用”，就知道错误会去哪里。

:::

::: details 第 8 题 · 透传参数与等待结果

`withLogging` 返回的新函数要能替代原函数使用，所以必须接受任意参数并原样转发，`...args` 就是“把所有参数收进数组，再用 `fn(...args)` 展开”。如果只写 `(a) => fn(a)`，多参数调用就会丢参数。

`await fn(...args)` 有两个作用：拿到 Promise 的结果再打印 `after`，并把原函数的拒绝（reject）继续传给调用者。如果忘记 `await`，`after` 会在异步工作完成前打印，日志顺序就乱了，而且错误不会被外层 `try/catch` 捕获。

:::

## 练习

1. 连续创建两个计数器，确认它们各自拥有独立的 `count`。
2. 把 `createCounter` 中的 `let count` 改成对象 `{ value: 0 }`，观察闭包捕获的是对象引用。
3. 给 `attach()` 增加第三个事件 `error`，思考为什么取消函数只移除它注册的那个 `handler`。
4. 写一个 `once(fn)` 高阶函数：返回的新函数最多调用原函数一次。

## 下一章

[第 13 章 常用语法与数据处理](13-js-syntax-destructuring.md) 会把解构、展开、可选链和数组方法集中练一遍，这些语法在 Pi 源码中出现频率极高。
