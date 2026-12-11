---
title: "第 18 章 类、this 与对象建模"
description: "理解 `class` 字段、构造函数、方法、私有字段、继承、`this` 绑定和组合。Pi 的 `SessionManager`、`AgentSession`、`OutputAccumulator` 等对象都封装了状态和行为，…"
---

# 第 18 章 类、this 与对象建模

## 本章目标

理解 `class` 字段、构造函数、方法、私有字段、继承、`this` 绑定和组合。Pi 的 `SessionManager`、`AgentSession`、`OutputAccumulator` 等对象都封装了状态和行为，读懂类定义是读源码的基本功。

## 前置知识

- 会创建对象、读取字段和调用函数。
- 理解函数参数与返回值。
- 知道对象变量保存的是引用。

## 关键术语

| 术语 | 含义 |
|---|---|
| 实例 | 用 `new` 从类创建出来的具体对象 |
| 构造函数 | `constructor` 方法，在创建实例时初始化字段 |
| 字段 | 每个实例持有的数据 |
| 方法 | 定义在类上、通常通过实例调用的函数 |
| 原型 | 多个实例共享方法查找的来源 |
| 绑定 | 决定 `this` 指向哪个对象 |

### 把类想成说明书与产品

`class Session { ... }` 是一张**产品说明书**，不是产品本身。`new Session()` 才按说明书造出一台机器（实例）。

| 概念 | 生活类比 | 在代码里 |
|---|---|---|
| 类 | 产品说明书 | `class Session {}` |
| 实例 | 按说明书造出的那一台 | `const s = new Session()` |
| 字段 | 这台机器自己的零件 | `s.messages`，每个实例各一份 |
| 方法 | 说明书上的操作步骤，所有机器共用 | `s.append()`，存在原型上 |
| 静态成员 | 印在说明书封面上的信息，不属于某台机器 | `Session.DEFAULT_MAX` |

所以两个实例各有自己的 `messages`，却调用同一个 `append` 函数。`new` 做的四件事正文已经列出——初学阶段只要记住“它造了个新对象，并让这个对象能找到方法”就够用了。

## 最小类

```js
class Counter {
  constructor(start = 0) {
    this.value = start;
  }

  increment() {
    this.value += 1;
    return this.value;
  }
}

const counter = new Counter(10);
console.log(counter.increment()); // 11
```

`new Counter(10)` 创建实例。构造函数中的 `this` 指向新实例。方法中的 `this` 通常指向调用它的实例。

`new` 大致做四件事：

1. 创建一个新的空对象。
2. 让这个对象能沿原型链找到类的方法。
3. 用这个对象作为 `this`，执行构造函数。
4. 返回这个对象；如果构造函数显式返回另一个对象，则返回那个对象。

可以在脑中把它画成一个实例连到共享方法区：

```mermaid
flowchart TB
    C1["counter 实例 1<br/>value = 10"] --> Proto["Counter.prototype<br/>increment()"]
    C2["counter 实例 2<br/>value = 0"] --> Proto
    Proto --> Base["Object.prototype<br/>toString() 等"]
```

`value` 是每个实例自己的数据；`increment()` 方法由实例共享。不要把“方法定义在类里”误解成“每个实例都复制了一份方法代码”。类字段箭头函数是例外，它会在每个实例上创建一个函数。

## 字段声明

现代 JavaScript 支持类字段：

```js
class Session {
  messages = [];
  leafId = null;

  append(message) {
    this.messages.push(message);
    this.leafId = message.id;
  }
}
```

每个实例都有自己的字段值。不要把一个可变对象放在原型上共享，除非你确实需要全局共享状态。

## 私有字段

以 `#` 开头的字段只能在类内部访问：

```js
class Queue {
  #items = [];

  push(item) {
    this.#items.push(item);
  }

  shift() {
    return this.#items.shift();
  }
}

const queue = new Queue();
queue.push("a");
console.log(queue.shift()); // "a"
```

外部代码不能写 `queue.#items`。这适合保护内部不变量，但不要把所有字段都私有化到连调试都困难。对需要被外部读取的状态，提供明确方法。

## `this` 取决于调用方式

```js
class Runner {
  name = "runner";

  run() {
    console.log(this.name);
  }
}

const runner = new Runner();
runner.run(); // "runner"

const run = runner.run;
run(); // 报错或输出 undefined，取决于严格模式
```

把方法单独取出后，调用时的 `this` 不再指向原实例。浏览器事件回调和 Node 回调中经常遇到这个问题。

### 箭头函数捕获外层 `this`

```js
class Runner {
  name = "runner";

  start() {
    setTimeout(() => {
      console.log(this.name); // 箭头函数沿用 start 的 this
    }, 10);
  }
}
```

箭头函数没有自己的 `this`，它捕获定义位置的 `this`。类字段箭头函数也常用：

```js
class Runner {
  name = "runner";

  run = () => {
    console.log(this.name);
  };
}

const run = new Runner().run;
run(); // "runner"
```

代价是每个实例都会创建一个新的函数对象，而不是共享原型方法。大量实例时要注意内存。

### `.bind(this)`

```js
class Runner {
  name = "runner";

  constructor() {
    this.run = this.run.bind(this);
  }

  run() {
    console.log(this.name);
  }
}
```

它同样创建绑定后的新函数。现代代码更常用箭头函数，或调用 `.bind` 时明确说明原因。

## 静态成员

```js
class SessionId {
  static create() {
    return crypto.randomUUID();
  }
}

console.log(SessionId.create());
```

静态方法属于类本身，不属于实例。工具函数如果不需要实例状态，通常做成普通函数，而不是为了“面向对象”塞进静态类。

## getter 与 setter

```js
class Usage {
  input = 0;
  output = 0;

  get total() {
    return this.input + this.output;
  }
}

const usage = new Usage();
usage.input = 10;
usage.output = 20;
console.log(usage.total); // 30
```

getter 看起来像属性，但每次读取都执行逻辑。不要在 getter 中做昂贵计算、I/O 或修改状态，否则调试时很容易误判。

## 继承

```js
class StorageError extends Error {
  constructor(message) {
    super(message);
    this.name = "StorageError";
  }
}

class FileStorageError extends StorageError {
  constructor(path, cause) {
    super(`文件存储失败: ${path}`, { cause });
    this.name = "FileStorageError";
    this.path = path;
  }
}
```

继承适合表达“是一种”的关系。`FileStorageError` 是一种 `StorageError`，`StorageError` 是一种 `Error`。

不要为了复用几行代码建立过深继承。组合通常更清晰：

```js
class SessionManager {
  constructor(storage) {
    this.storage = storage;
  }
}
```

这里 `SessionManager` 使用 storage，而不是继承 storage。

```mermaid
flowchart TD
    File["FileStorageError 实例"] --> FileProto["FileStorageError.prototype"]
    FileProto --> StorageProto["StorageError.prototype"]
    StorageProto --> ErrorProto["Error.prototype"]
    ErrorProto --> ObjectProto["Object.prototype"]
    Lookup["读取实例属性时沿原型链向上查找"] -.-> File
```

## 类的职责边界

一个好的类通常满足：

- 状态集中在一个明确位置。
- 外部通过方法和事件观察变化。
- 内部字段不被随意修改。
- 构造完成后不会处于半初始化状态。
- 释放资源有明确方法。

阅读 `packages/coding-agent/src/core/session-manager.ts` 时，重点看：

- 构造函数接收哪些依赖。
- 哪些字段保存 Session 状态。
- `append...` 和 `branch` 如何改变状态。
- 哪些方法只读文件，哪些方法写文件。
- 文件句柄、监听器和缓存如何关闭。

## 类与事件

Pi 的 `AgentSession` 既保存状态，也向外发事件。典型用法是：

```ts
const unsubscribe = session.subscribe((event) => {
  console.log(event.type);
});

try {
  await session.prompt("hello");
} finally {
  unsubscribe();
}
```

类内部维护监听器集合，外部通过 `subscribe` 注册。必须理解返回值的含义：有些 API 返回取消订阅函数，有些返回 `void`，有些返回 `Promise`。不要凭名字猜。

## 对象生命周期

创建和销毁同样重要：

```ts
const { session } = await createAgentSession();
try {
  await session.prompt("列出文件");
} finally {
  session.dispose();
}
```

`dispose()` 通常负责解绑事件、终止后台工作、释放扩展上下文。缺少清理会导致定时器继续运行、文件句柄泄漏或进程不退出。

## 读一个类时先找四件事

Pi 的类通常较长，不需要从第一行背到最后。先找：

1. 有哪些字段，哪个字段是长期状态，哪个只是临时缓存？
2. 构造函数接收什么依赖，是否启动了定时器、流或监听器？
3. 外部真正调用哪些公共方法，哪些只是内部辅助？
4. 谁负责清理，`dispose()`、`close()` 或 `abort()` 会停止什么？

这四件事能帮你画出对象生命周期。一个 `AgentSession` 不只是“保存消息的结构”，它还拥有正在运行的 Agent、队列、扩展上下文和后台任务。

## 实验：验证 `this`

```js
class Logger {
  prefix = "[pi]";

  withMethod() {
    console.log(this.prefix, "method");
  }

  withArrow = () => {
    console.log(this.prefix, "arrow");
  };
}

const logger = new Logger();
const method = logger.withMethod;
const arrow = logger.withArrow;

try {
  method();
} catch (error) {
  console.log("method failed:", error.message);
}

arrow();
```

用 `node --input-type=module` 运行，观察两种绑定方式的差异。

### this 的四条口诀

1. **普通调用看左边**：`obj.method()` 里 `this` 是 `obj`；把 `method` 取出来单独调用，左边没了，`this` 就丢了。
2. **箭头函数借外层**：箭头函数没有自己的 `this`，它借用定义时所在作用域的 `this`，适合做回调。
3. **`.bind()` 钉死**：`const fn = obj.method.bind(obj)` 生成一个永远指向 `obj` 的版本。
4. **类字段箭头最省心**：`append = (msg) => { this.messages.push(msg) }`，每个实例都有一份函数，天然绑定实例。

事件订阅最容易踩第 1 条：`session.subscribe(session.handleEvent)` 传进去的是“裸方法”，调用时左边是事件系统而不是 session。改成 `session.subscribe(e => session.handleEvent(e))` 或 `.bind(session)` 即可。

## 自测

1. `new` 调用时构造函数中的 `this` 指向什么？
2. 为什么把实例方法作为回调传入可能丢失 `this`？
3. 私有字段 `#items` 与普通字段有什么区别？
4. 继承和组合各自适合什么关系？
5. 为什么长期运行的 Session 必须有明确的 `dispose()` 或关闭流程？
6. 为什么把实例方法作为回调传给 `subscribe` 会丢失 `this`？
7. 私有字段 `#items` 为什么不能从外部访问？


### 参考答案

::: details 第 1 题 · new 与实例 this
指向新创建的实例对象。`new` 大致做四件事：创建空对象、让它沿原型链找到类的方法、以它为 `this` 执行构造函数、返回这个对象（除非构造函数显式返回另一个对象）。

所以构造函数里的 `this.value = start` 写的是这个实例自己的字段；方法定义在 `Counter.prototype` 上，由所有实例共享，不会每个实例复制一份。
:::

::: details 第 2 题 · 方法丢失 this
`this` 由调用方式决定，不由定义位置决定。`runner.run()` 的接收者是 `runner`，`this` 指向实例；把方法取出后写成 `const run = runner.run; run()`，调用时没有接收者，`this` 是 `undefined`（严格模式 / ESM）或全局对象，读 `this.name` 就报错或得到 `undefined`。

修复方式：类字段箭头函数（捕获实例 `this`，代价是每个实例一份函数）、构造函数里 `.bind(this)`，或调用处包一层 `() => runner.run()`。
:::

::: details 第 3 题 · 私有字段的边界
`#items` 只能在类体内部访问，外部写 `queue.#items` 是语法错误，用来保护内部不变量；普通字段外部可读可写。

但私有化不是目的：需要被外部观察或调试的状态应通过明确方法或 getter 暴露。全私有会让排查和测试都变困难；`#` 是语言级的品牌检查，不是命名约定。
:::

::: details 第 4 题 · 继承与组合
继承表达“是一种”：`FileStorageError` 是一种 `StorageError`，`StorageError` 是一种 `Error`，适合需要多态和统一捕获的错误层次。

组合表达“有一个 / 使用一个”：`SessionManager` 持有 `storage` 而不是继承它。为复用几行代码建立过深继承，会让改动沿链扩散；组合把依赖放在构造函数里注入，更容易替换和测试。Pi 的类大量采用构造注入依赖。
:::

::: details 第 5 题 · 资源清理与 dispose
长期运行的 Session 不只保存消息，还拥有正在运行的 Agent、队列、扩展上下文、监听器、定时器和文件句柄。没有关闭流程，监听器会泄漏、定时器让事件循环保持存活、句柄耗尽、进程无法退出，测试之间也会互相污染。

`dispose()` 负责解绑事件、终止后台工作、释放扩展上下文。调用方用 `try/finally` 保证执行，和创建时的 `createAgentSession()` 配对。
:::

::: details 第 6 题 · 传出去的是裸方法

`session.subscribe(session.handleEvent)` 只把函数本身交给事件系统，不带着 `session` 这个“调用者”。事件系统以后调用它时写成 `fn(event)`，左边没有对象，`this` 就变成 `undefined`（模块严格模式下）。

三种修复：箭头函数包装 `e => session.handleEvent(e)`、`.bind(session)`、或把方法定义成类字段箭头函数。哪种都行，关键是让调用发生时 `this` 仍指向实例。

:::

::: details 第 7 题 · 私有字段是语言级封装

`#items` 是真正私有的：它不是约定（如 `_items`），而是语法规则——类外部访问 `obj.#items` 直接 SyntaxError/TypeError，连 `Object.keys()` 和 `JSON.stringify()` 都看不到它。

这带来两个好处：外部代码无法绕过你的不变量（例如必须经 `append()` 才能改列表）；子类也不会意外覆盖同名字段。代价是调试器里查看稍麻烦，以及不能用字符串动态访问。

:::
## 练习

1. 创建一个 `Session` 类，包含 `messages`、`leafId` 和 `append()`，再创建两个实例确认字段互不影响。
2. 把 `append` 方法取出单独调用，观察 `this` 错误，再用箭头函数或 `.bind()` 修复。
3. 给类增加 `dispose()`，在其中清除一个 `setInterval`，验证进程能正常退出。
4. 画出一个实例、类原型和共享方法之间的关系图。
5. 在 Pi 源码中选一个类，写下它的字段、构造依赖、公共方法和清理方法。

## 在 Pi 中继续观察

阅读 `packages/agent/src/agent.ts` 的 `Agent` 类、`packages/coding-agent/src/core/agent-session.ts` 的 `AgentSession` 类和 `packages/coding-agent/src/core/tools/output-accumulator.ts` 的 `OutputAccumulator` 类。比较它们分别把哪些状态留在实例中，哪些行为交给普通函数。

下一章：[第 19 章 给 JavaScript 开发者的 TypeScript](19-ts-for-js.md)。
