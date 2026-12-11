---
title: "第 17 章 错误、类型与边界校验"
description: "理解 JavaScript 的动态类型、`Error`、同步与异步错误、错误传播和边界校验。你不需要一开始就记住所有类型，但必须能判断“这里可能是什么值，失败时会发生什么”。"
---

# 第 17 章 错误、类型与边界校验

## 本章目标

理解 JavaScript 的动态类型、`Error`、同步与异步错误、错误传播和边界校验。你不需要一开始就记住所有类型，但必须能判断“这里可能是什么值，失败时会发生什么”。

## 前置知识

- 会读函数调用栈中的文件名和行号。
- 知道 `try/catch/finally` 的基本写法。
- 理解 `null` 与 `undefined` 的区别。

## 关键术语

| 术语 | 含义 |
|---|---|
| 抛出 | 用 `throw` 让当前流程进入错误状态 |
| 捕获 | 用 `catch` 接收并处理错误 |
| 传播 | 当前函数不处理，让错误继续交给调用者 |
| 错误边界 | 一个明确决定“在这里处理还是继续抛”的位置 |
| 运行时校验 | 程序运行时检查外部数据是否真的符合假设 |
| `cause` | 在包装错误时保留原始底层错误 |

## JavaScript 的值有类型，变量没有

```js
let value = "hello"; // 现在是字符串
value = 42;          // 现在是数字
value = { ok: true }; // 现在是对象
```

变量本身不固定类型。函数参数、返回值、对象字段也一样，除非 TypeScript 静态检查帮你约束。

```js
function add(a, b) {
  return a + b;
}

add(1, 2);       // 3
add("1", "2");   // "12"
add(1, "2");     // "12"
```

这是 Pi 使用 TypeScript 的原因之一：在开发阶段发现类型错误，而不是等运行到用户现场才出错。

## 常见类型判断

```js
typeof "text";          // "string"
typeof 1;               // "number"
typeof true;            // "boolean"
typeof undefined;       // "undefined"
typeof 1n;              // "bigint"
typeof Symbol();        // "symbol"
typeof function () {};  // "function"
typeof {};              // "object"
typeof null;            // "object"（历史遗留）
Array.isArray([]);      // true
```

`null` 的 `typeof` 结果不可靠。判断 `null` 要直接比较：

```js
value === null;
value === undefined;
value == null; // 同时匹配 null 和 undefined，不推荐在大项目中混用
```

## 不要用真值判断代替类型校验

```js
if (value) {
  // value 不是空字符串、0、false、null、undefined 或 NaN
}
```

这个条件无法区分 `0` 和 `undefined`。如果 `0` 是合法值，应该显式判断：

```js
if (value !== undefined) {
  // 包括 0 和空字符串
}
```

输入来自文件、网络、命令行或扩展时，都属于不可信边界。不能因为“正常情况下应该有值”就跳过校验。

### 把错误想成病历

一个 `Error` 对象就像一份病历，四个字段各司其职：

| 字段 | 类比 | 用途 |
|---|---|---|
| `name` | 诊断类别（`TypeError`、`FileError`） | 程序按类别分支处理 |
| `message` | 主诉，一句话说明发生了什么 | 写给人看，要具体 |
| `stack` | 就诊记录：在哪一行、经过哪些函数调用 | 定位代码位置 |
| `cause` | 上一家医院的诊断（原始错误） | 包装错误时保留底层原因 |

写 `throw new Error("读取配置失败: " + err.message)` 会把 `cause` 丢掉；推荐 `throw new Error("读取配置失败", { cause: err })`，并在边界处决定把哪些信息展示给用户。

## `Error` 对象

```js
const error = new Error("读取配置失败");
console.log(error.message); // 读取配置失败
console.log(error.name);    // Error
console.log(error.stack);   // 创建错误时的调用栈
```

抛出错误：

```js
function parsePort(text) {
  const port = Number(text);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`端口不合法: ${text}`);
  }
  return port;
}
```

`throw` 可以抛出任意值，但不建议抛出字符串或普通对象。`Error` 带调用栈，便于定位。

### 先读懂一个真实报错

初学者最常看到的是这种错误：

```text
TypeError: Cannot read properties of undefined (reading 'id')
    at loadSession (file:///tmp/session.mjs:4:20)
    at main (file:///tmp/session.mjs:12:3)
```

它由三部分组成：

1. `TypeError` 是错误类别。
2. `Cannot read properties of undefined (reading 'id')` 说明你在一个 `undefined` 上读取 `.id`。
3. 下面的 `at ...` 是调用栈，最上面通常是错误发生位置，往下是调用它的函数。

对应的错误代码通常长这样：

```js
function loadSession(data) {
  return data.session.id;
}

const data = {};
loadSession(data);
```

`data.session` 是 `undefined`，再读取 `.id` 就抛错。修复不是简单加一个 `?.` 让错误消失，而是要先决定：缺失 `session` 是否合法？如果合法，应该返回什么默认值？如果不合法，应该抛出带有上下文的错误。

```js
function loadSession(data) {
  if (!data.session) {
    throw new Error("Session 数据缺少 session 字段");
  }
  return data.session.id;
}
```

`?.` 适合“缺失是正常情况”的读取；如果缺失代表输入损坏，应尽早用清楚的信息失败。

## 自定义错误类型

```js
class ConfigError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "ConfigError";
  }
}

try {
  throw new ConfigError("缺少 API key");
} catch (error) {
  if (error instanceof ConfigError) {
    console.error("配置问题", error.message);
  } else {
    throw error;
  }
}
```

自定义错误适合调用方需要区分失败种类的情况。仅用于展示消息时，普通 `Error` 通常够用。

## 未知错误

JavaScript 中 `catch` 捕获到的值不一定是 `Error`：

```js
try {
  throw "字符串错误";
} catch (error) {
  console.log(error); // "字符串错误"
}
```

TypeScript 中安全的处理方式是把 `error` 当作 `unknown`：

```ts
function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
```

不要写 `catch (error: Error)` 然后直接读取 `error.message`。运行时的值可能不符合假设。

## `cause` 保留原始错误

```js
try {
  await readFile(path, "utf8");
} catch (error) {
  throw new Error(`无法读取 ${path}`, { cause: error });
}
```

外层错误提供业务上下文，`cause` 保留底层错误。打印时很多运行时和日志工具会展示错误链。

## `finally` 做清理

```js
const handle = await open("data.txt", "r");
try {
  return await handle.readFile("utf8");
} finally {
  await handle.close();
}
```

`finally` 无论成功、失败还是提前 `return` 都会执行。适合关闭文件、释放锁、停止子进程、移除事件监听器。

注意：`finally` 中如果 `return`，会覆盖之前的返回值或错误。一般只在清理逻辑中写 `await`，不要写 `return`。

## 异步错误

```js
async function run() {
  throw new Error("异步失败");
}

run(); // 产生 rejected Promise
```

未处理的异步错误可能表现为：

- Node 进程打印 `unhandledRejection`。
- 未来的 Node 版本按配置终止进程。
- 测试框架报告失败。
- 在某些事件回调中静默丢失。

以下写法的问题：

```js
run();
```

应该等待或捕获：

```js
await run();
```

或者在确实不等待的入口处：

```js
void run().catch((error) => {
  console.error(error);
});
```

`void` 只是明确表示忽略 Promise 返回值，不是捕获错误。

## 错误边界

错误边界是“这一层负责把异常转换成安全结果”的位置。典型边界：

- CLI 参数解析。
- HTTP 请求处理。
- JSON 文件读取。
- 工具执行。
- 扩展加载。
- Provider 流结束。

例如工具执行：

```ts
try {
  const result = await tool.execute(args, signal);
  return { content: result.content, isError: false };
} catch (error) {
  return {
    content: [{ type: "text", text: errorMessage(error) }],
    isError: true,
  };
}
```

工具抛错被转换成模型可见的 `isError: true` tool result。这样 Agent Loop 不用因为单个工具失败而中断，模型能看到失败信息并决定下一步。

```mermaid
flowchart LR
    Throw["工具抛出错误"] --> Catch["工具执行边界 catch"]
    Catch --> Result["toolResult<br/>isError = true"]
    Result --> Model["模型看到失败信息"]
    Model --> Next["决定重试、换参数或停止"]
```

阅读 `packages/agent/src/agent-loop.ts` 中的工具执行部分，观察这一转换发生在哪一层。

## 错误信息写给谁

不同读者需要不同信息：

- 用户：下一步能做什么。
- 开发者：哪个文件、哪个参数、哪个 Provider。
- 模型：工具失败的稳定描述，便于决定是否重试。

不要只写“出错了”。但也不要把密钥、完整请求体或敏感文件内容放进错误消息。

## 实验：错误链

```js
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error("JSON 格式错误", { cause: error });
  }
}

try {
  parseJson("{bad json}");
} catch (error) {
  console.error(error.message);
  console.error("原因:", error.cause?.message);
  console.error("栈:", error.stack);
}
```

### 读报错的四步法

1. **先看第一行**：`TypeError: ...` 告诉你是哪类错误、关键点是什么。
2. **再看第一个 `at`**：它通常是错误真正发生的位置；下面的 `at` 是调用链，从下往上读可以还原“谁调用了谁”。
3. **找最近的 `catch`**：错误只会沿调用栈向上抛，直到被 `try/catch` 接住；没有就到进程顶层。
4. **问这是哪一层的问题**：工具边界应转成工具结果，业务层应补上下文后上抛，用户面前则要脱敏（第 34 章）。

拿到报错先别改代码，把这四步在纸上写一遍，通常就已经知道该改哪一行了。

## 自测

1. `typeof null` 是什么？为什么不能依赖它判断空值？
2. `catch` 中为什么不能假定 `error` 一定有 `message`？
3. `finally` 适合做什么？
4. 工具执行为什么要把异常转换成 tool result？
5. 什么情况下应该让错误继续向上抛出？
6. `throw err` 与 `throw new Error("上下文", { cause: err })` 有什么区别？
7. 为什么 `catch` 里拿到的 `error` 不能直接当 `Error` 用？


### 参考答案

::: details 第 1 题 · typeof null 的历史遗留
`typeof null` 是 `"object"`，这是早期实现的遗留行为，不能用来判断空值。同理 `typeof` 也无法区分数组和普通对象（都是 `"object"`）。

判断空值要显式比较：`value === null` 判断 null，`value === undefined` 判断 undefined；`value == null` 能同时匹配两者，但大项目中不推荐混用宽松相等。数组用 `Array.isArray`。
:::

::: details 第 2 题 · catch 的值不可假定
`throw` 可以抛出任意值：字符串、数字、普通对象。`catch (error)` 拿到的运行时值没有类型保证，直接读 `error.message` 可能得到 `undefined`，也可能在后续逻辑中出错。

安全做法是把参数当作 `unknown`，先 `error instanceof Error` 收窄，否则用 `String(error)`。本章的 `errorMessage(error: unknown)` 就是这个模式；不要写 `catch (error: Error)` 然后直接访问字段。
:::

::: details 第 3 题 · finally 的清理职责
`finally` 在成功、失败和提前 `return` 时都会执行，适合关闭文件句柄、释放锁、停止子进程、移除事件监听器。

注意它不改变原值、也不吞掉原错误，除非自己抛错或返回 rejected Promise。不要在 `finally` 里写 `return`，那会覆盖之前的返回值或错误；清理逻辑用 `await` 完成即可。
:::

::: details 第 4 题 · 工具错误的转换边界
工具执行是错误边界：单个工具失败不应该让整个 Agent Loop 中断。`catch` 把异常转换成模型可见的 tool result，内容用 `errorMessage(error)`，并标记 `isError: true`。

模型看到失败描述后可以决定重试、换参数或停止；Agent Loop 继续调度下一轮。错误消息是写给模型的稳定描述，不能包含密钥、完整请求体或敏感文件内容。
:::

::: details 第 5 题 · 何时继续向上抛出
当前层没有恢复策略，或只能补充上下文时，就让错误继续向上：调用方需要知道失败原因，或需要统一在 CLI、HTTP、工具执行等边界转换。

可以在 `catch` 里包装后重抛，保留原因：`throw new Error(\`无法加载 Session: ${path}\`, { cause: error })`。只有当前层确实能处理（有默认值、能重试、能降级）时才捕获；否则吞掉错误会让问题难以定位。
:::

::: details 第 6 题 · 保留原因 vs 保留上下文

`throw err` 原样抛出，底层信息完整但缺少“在哪个业务步骤失败”的上下文。`throw new Error("解析会话失败", { cause: err })` 新增了上下文，同时通过 `cause` 保留原始错误与堆栈，调试时仍可一层层往里看。

注意不要写 `throw new Error("失败: " + err.message)`：字符串拼接会丢掉 `cause` 和原始 `stack`。

:::

::: details 第 7 题 · catch 的类型是 unknown

JS 允许 `throw "字符串"`、`throw 42`，TypeScript 因此把 `catch (e)` 里的 `e` 视为 `unknown`。直接用 `e.message` 会编译报错，运行时也可能是 `undefined`。

正确做法：先用 `instanceof Error` 或自定义错误类收窄再访问；在工具边界统一包装成 `{ content, isError }`，保证上层看到的一定是结构化结果（第 44 章）。

:::
## 练习

1. 运行本章的 `loadSession` 例子，完整读出错误的名称、消息和调用栈。
2. 分别用可选链和显式 `if` 处理缺失的 `session`，说明两者语义差异。
3. 写一个 `readJsonFile(path)`，在文件不存在、JSON 语法错误、字段缺失时给出三种可区分的错误。
4. 把工具边界示例改成一个真实函数，确保任何异常都返回 `isError: true`，且不泄露密钥。
5. 找一个 Node 内置模块的错误，记录它的 `code`、`message`、`stack` 和 `cause`。

## TypeScript 的作用

TypeScript 在代码运行前检查可能的类型错误，但不能替代运行时校验。来自 JSON、HTTP、CLI、扩展和模型输出的数据仍然必须检查。第 19 章会系统讲 TypeScript 类型语法。

下一章：[第 18 章 类、this 与对象建模](18-js-classes-this.md)。
