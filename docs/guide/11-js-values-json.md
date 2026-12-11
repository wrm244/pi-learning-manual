---
title: "第 11 章 值、对象与 JSON"
description: "分清原始值与对象引用，理解可变性、浅拷贝、深拷贝、相等判断和 JSON 序列化。Agent 项目中的消息、工具参数、配置和 Session 记录都是嵌套对象，这些知识会直接影响你能否正确修改数据。"
---

# 第 11 章 值、对象与 JSON

## 本章目标

分清原始值与对象引用，理解可变性、浅拷贝、深拷贝、相等判断和 JSON 序列化。Agent 项目中的消息、工具参数、配置和 Session 记录都是嵌套对象，这些知识会直接影响你能否正确修改数据。

## 前置知识

- 会创建对象和数组，能用点号或方括号读取字段。
- 知道 `const` 和 `let` 的区别。
- 能在 Node 中运行一个 `.mjs` 文件并查看 `console.log`。

## 关键术语

| 术语 | 含义 |
|---|---|
| 原始值 | 数字、字符串、布尔值等按值保存的数据 |
| 引用 | 指向堆中某个对象的地址 |
| 浅拷贝 | 只复制第一层，嵌套对象仍共享 |
| 深拷贝 | 递归复制嵌套数据，得到彼此独立的树 |
| JSON | 只包含对象、数组、字符串、数字、布尔值和 `null` 的文本格式 |
| 信任边界 | 外部输入第一次进入程序、必须开始校验的位置 |

## 先看一个会悄悄改坏数据的问题

下面这段代码看起来只是“复制配置再修改副本”：

```js
const original = {
  model: "demo",
  options: { temperature: 0 },
};

const copy = { ...original };
copy.options.temperature = 1;

console.log(original.options.temperature);
```

输出是 `1`，不是 `0`。原因不是 `...` 失效了，而是它只复制了外层对象。`original.options` 和 `copy.options` 仍然指向同一个嵌套对象。

```mermaid
flowchart LR
    Original["original 变量"] --> Root["外层对象"]
    Copy["copy 变量"] --> Root
    Root --> Options["options 对象"]
    Options --> Temperature["temperature"]
```

在 Agent 项目里，这种错误尤其危险。你可能只想修改“这一次请求的临时配置”，却改到了共享的 Session 记录、工具参数或 UI 正在读取的消息对象。

所以本章不是背诵类型名称，而是要建立一个画面：**变量里装的是值；当值是对象时，变量保存的是指向对象的引用。**

### 用便利贴和钥匙理解“值”与“引用”

把变量想成一个贴了名字的抽屉：

- **原始值**像便利贴，上面直接写着内容（`1`、`"pi"`）。把便利贴从 `a` 抽屉复制到 `b` 抽屉，两张纸互不干扰；改 `b` 不影响 `a`。
- **对象**像一把钥匙，抽屉里放的是钥匙，真正的东西在另一个叫“堆”的仓库里。`const b = a` 复制的是钥匙，两把钥匙开同一个仓库门。改仓库里的东西，两边都看见变化。

记住一句口诀：**赋值和传参复制的是抽屉里的东西；如果那东西是钥匙，复制的是钥匙，不是仓库。**

`const` 固定的是“抽屉里不能换钥匙”，不是“仓库不能改东西”。所以 `config.debug = true` 合法，`config = {}` 报错。

## 原始值

JavaScript 的原始值包括：

```js
undefined
null
boolean
number
bigint
string
symbol
```

原始值按值比较：

```js
const a = 1;
const b = 1;
console.log(a === b); // true

const s1 = "pi";
const s2 = "pi";
console.log(s1 === s2); // true
```

字符串不可变：

```js
let name = "pi";
name.toUpperCase();
console.log(name); // "pi"
name = name.toUpperCase();
console.log(name); // "PI"
```

## 对象与数组是引用

```js
const a = { count: 1 };
const b = a;
b.count = 2;
console.log(a.count); // 2
```

`a` 和 `b` 指向同一个对象。`const` 只禁止重新赋值变量，不禁止修改对象内容：

```js
const config = { debug: false };
config.debug = true; // 允许
// config = {};      // 不允许
```

数组同理：

```js
const list = [1, 2];
const alias = list;
alias.push(3);
console.log(list); // [1, 2, 3]
```

## 比较的是引用

```js
console.log({ a: 1 } === { a: 1 }); // false
console.log([1] === [1]);             // false

const x = { a: 1 };
const y = x;
console.log(x === y); // true
```

对象内容相同不代表同一个对象。需要比较内容时要逐字段比较，或使用专门的深比较工具。仓库规则明确要求不要为了比较而反复 `JSON.stringify`，因为每次都会分配字符串。

## 浅拷贝

对象展开：

```js
const original = { a: 1, nested: { b: 2 } };
const copy = { ...original };

copy.a = 10;
console.log(original.a); // 1

copy.nested.b = 20;
console.log(original.nested.b); // 20
```

展开只复制第一层。嵌套对象仍然是共享引用。

数组浅拷贝：

```js
const numbers = [1, 2, 3];
const copy = [...numbers];
```

`Array.prototype.slice()`、`Object.assign()` 也属于浅拷贝。

## 深拷贝

需要完全独立时可以使用 `structuredClone`：

```js
const original = {
  a: 1,
  nested: { b: 2 },
  list: [1, 2, 3],
};

const copy = structuredClone(original);
copy.nested.b = 20;
console.log(original.nested.b); // 2
```

`structuredClone` 不能克隆函数、Promise、类实例的方法等。它适合纯数据。

不要用 `JSON.parse(JSON.stringify(value))` 做通用深拷贝，因为它会：

- 丢失 `undefined`、函数、`Symbol`。
- 把 `NaN`、`Infinity` 变成 `null`。
- 把 `Date` 变成字符串。
- 把 `Map`、`Set` 变成空对象。
- 在循环引用时抛错。

### 用“打包清单”理解 JSON 的边界

把 `JSON.stringify` 想成把行李打包成一张标准清单：

- 清单只认六种东西：数字、字符串、布尔、`null`、数组、对象。
- 函数、Symbol、`undefined` 没法写进清单，直接被划掉；`NaN` 和 `Infinity` 写成 `null`。
- `Date` 会被改写成 ISO 字符串，`Map`/`Set` 写成空对象 `{}`。
- 数组里的 `undefined` 占一个位置，只能写 `null`。

所以“能 `stringify` 成功”不等于“数据完整”。序列化是**有损转换**。反过来，`JSON.parse` 只检查清单格式对不对，不检查内容是不是你要的——`{"path": 7}` 格式完全合法，但路径应该是字符串。这就是“解析之后仍要校验”的原因。

动手验证（新建 `json-boundary.mjs` 运行）：

```js
const value = {
  a: undefined,
  b: NaN,
  c: new Date("2025-01-01"),
  d: new Map([["k", 1]]),
  list: [undefined],
};
console.log(JSON.stringify(value));
// {"b":null,"c":"2025-01-01T00:00:00.000Z","d":{},"list":[null]}
```

`a` 整个字段消失，`b` 变成 `null`，`d` 变成空对象，数组里的 `undefined` 占位变成 `null`。亲眼看到输出，比背规则印象更深。

## 对象与 JSON 不是一回事

JavaScript 对象：

```js
const value = {
  name: "pi",
  fn: () => 1,
  when: new Date(),
  missing: undefined,
};
```

JSON 只支持：

```text
null, boolean, number, string, array, object
```

并且对象的键必须是字符串。`JSON.stringify(value)` 会得到：

```json
{"name":"pi","when":"2025-01-01T00:00:00.000Z"}
```

函数和 `undefined` 被忽略。数组里的 `undefined` 会变成 `null`。

## `JSON.stringify` 的常用参数

```js
JSON.stringify(value, null, 2);
```

第三个参数控制缩进。日志和示例中常用 2 个空格。不要在生产环境的每个热路径都做格式化，开销更高。

第二个参数可以是替换函数：

```js
const safe = JSON.stringify(user, (key, value) => {
  if (key === "password") return "[redacted]";
  return value;
});
```

也可以用数组选择字段：

```js
JSON.stringify(user, ["id", "name"]);
```

## `JSON.parse` 的错误边界

```js
try {
  const data = JSON.parse(text);
  console.log(data);
} catch (error) {
  console.error("invalid JSON", error);
}
```

`JSON.parse` 返回 `any` 或 `unknown` 风格的动态值。不要因为解析成功就假设字段存在：

```js
const data = JSON.parse(text);
if (typeof data !== "object" || data === null) {
  throw new Error("expected object");
}
if (typeof data.name !== "string") {
  throw new Error("name must be a string");
}
```

真实项目中，外部文件、HTTP 请求、模型工具参数都属于信任边界，必须校验。

## 数字细节

```js
0.1 + 0.2 === 0.3; // false
Number.isInteger(1.0); // true
Number.isFinite(Infinity); // false
Number.isNaN(NaN); // true
```

金融计算不要直接用浮点数累加。Agent 的 Token 计数和费用通常用整数或专门的处理方式，但仍要避免累计误差。

大整数使用 `bigint`：

```js
const big = 9007199254740993n;
```

`bigint` 不能直接和 `number` 混算，也不能直接 JSON 序列化。

## 可选链与空值合并

```js
const city = user?.profile?.address?.city;
const name = input ?? "anonymous";
```

- `?.` 在左边是 `null` 或 `undefined` 时短路。
- `??` 只在左边是 `null` 或 `undefined` 时使用右边。

不要混淆：

```js
0 || 10;  // 10
0 ?? 10;  // 0
"" || "x"; // "x"
"" ?? "x"; // ""
```

## 在 Agent 数据中的应用

一条助手消息可能是：

```js
{
  role: "assistant",
  content: [
    { type: "text", text: "I will read the file." },
    { type: "toolCall", id: "call_1", name: "read", arguments: { path: "package.json" } }
  ],
  usage: { input: 120, output: 30 },
  stopReason: "toolUse"
}
```

如果你做浅拷贝后修改 `content[0].text`，原消息也会变。错误的“修改历史”可能破坏 Session 一致性或 UI 显示。

安全的做法通常是创建新对象，而不是原地改共享状态：

```js
const updated = {
  ...message,
  content: message.content.map((block) =>
    block.type === "text" ? { ...block, text: "new text" } : block
  ),
};
```

## 常见误区

### `const` 等于对象不可变

`const` 限制的是变量重新指向另一个值，不是对象内部字段：

```js
const config = { debug: false };
config.debug = true; // 合法

// config = { debug: true }; // 语法错误
```

需要“只读视图”时，应该由代码约定、类型或 `Object.freeze()` 表达。即使冻结，也要先确认被冻结的对象有没有嵌套。`Object.freeze()` 默认只冻结第一层。

### 浅拷贝等于深拷贝

下面三种写法都只复制第一层：

```js
const a = { ...source };
const b = Object.assign({}, source);
const c = array.slice(); // 仅用于数组
```

只要字段里还有对象、数组、`Map` 或 `Set`，就要继续问：这些内部值是否也需要独立。

### 用 `JSON.parse(JSON.stringify(value))` 做通用深拷贝

它看起来短，但会丢失 `undefined`、函数和 `Symbol`，改变日期类型，把 `Map`/`Set` 变成空对象，还会在循环引用时抛错。纯数据可以优先考虑 `structuredClone()`；包含函数、类实例或特殊对象时，要写明确的复制逻辑。

### 解析成功就认为数据可信

`JSON.parse` 只保证“文本符合 JSON 语法”，不保证字段存在、类型正确或数值在范围内。外部 JSON 是信任边界，必须校验。比如模型返回的 `{ "path": 7 }` 是合法 JSON，但不是合法的路径参数。

### 用 `===` 比较对象内容

`===` 比较的是引用。两个字段完全相同的对象不是同一个对象，除非它们共享同一个引用。需要按内容比较时，逐字段比较，或者使用项目已有的深比较工具；不要在热路径里反复 `JSON.stringify` 来比较。

## 自测

1. `const` 对象为什么可以修改属性？
2. 浅拷贝和深拷贝的区别是什么？
3. 两个内容相同的对象为什么 `===` 为 `false`？
4. `JSON.stringify` 会丢失哪些值？
5. `??` 和 `||` 有什么区别？
6. 为什么外部 JSON 解析后还要校验字段？
7. `{ ...original, nested: { ...original.nested } }` 为什么比 `{ ...original }` 更安全？
8. `JSON.parse(text)` 成功后，为什么还要检查字段类型？

### 参考答案

::: details 第 1 题 · const 与对象可变性
`const` 限制的是变量绑定：不能让它重新指向另一个值。对象的内容存在堆上，改属性不改变变量指向，所以允许。这对配置和消息对象很危险，因为共享引用会被一起改。需要只读时用代码约定、类型或 `Object.freeze()` 表达，但 `Object.freeze()` 默认只冻结第一层，嵌套对象仍可修改。
:::

::: details 第 2 题 · 浅拷贝与深拷贝
浅拷贝只复制第一层，`{ ...original }`、`Object.assign()`、`slice()` 都是如此，嵌套对象仍与原对象共享引用，所以改 `copy.nested.b` 会影响 `original`。深拷贝递归复制整棵嵌套结构，`structuredClone()` 得到彼此独立的树，适合纯数据；它不能克隆函数、Promise 和类实例方法。
:::

::: details 第 3 题 · 引用相等的含义
`===` 比较对象时比的是引用，不是内容。`{ a: 1 } === { a: 1 }` 两边是两个不同的堆对象，所以为 `false`；只有像 `const y = x` 那样指向同一个对象才为 `true`。需要按内容比较时逐字段比较，或使用项目已有的深比较工具，不要在热路径里反复 `JSON.stringify`。
:::

::: details 第 4 题 · JSON 序列化丢失的值
对象里的 `undefined`、函数和 `Symbol` 会被忽略，字段直接消失；数组里的 `undefined` 变成 `null`。`NaN` 和 `Infinity` 变成 `null`，`Date` 变成 ISO 字符串，`Map`、`Set` 变成空对象，循环引用会抛错，`bigint` 不能直接序列化。所以 `JSON.parse(JSON.stringify())` 不是通用深拷贝。
:::

::: details 第 5 题 · 空值合并与逻辑或
`||` 在左侧是任何 falsy 值时取右侧，包括 `0`、空字符串、`false` 和 `NaN`；`??` 只在左侧是 `null` 或 `undefined` 时才取右侧。用户配置里的 `temperature: 0` 或空字符串可能是合法值，用 `||` 会被悄悄替换掉，因此这类“只补缺失值”的场景要用 `??`。
:::

::: details 第 6 题 · 外部 JSON 的信任边界
`JSON.parse` 只保证文本符合 JSON 语法，返回的是动态值，不保证字段存在、类型正确或数值在范围内。模型返回的 `{ "path": 7 }` 是合法 JSON，却不是合法路径参数。外部文件、HTTP 响应、工具参数都是信任边界，解析后要判 `typeof`、判 `null`，再逐字段校验后才使用。
:::

::: details 第 7 题 · 逐层重建才独立

`{ ...original }` 只复制第一层，`original.nested` 和副本的 `nested` 是同一个对象。手动再展开一层 `nested: { ...original.nested }`，让嵌套对象也变成新的，改 `copy.nested.b` 就不会影响原对象。

如果嵌套更深（三层、四层），逐层展开很快就会写不完，这时用 `structuredClone()`，或者把需要改动的那一支单独重建、其余共享。关键是问清楚“哪一部分会被修改”，只让那部分独立即可，不必盲目深拷贝整棵树。

:::

::: details 第 8 题 · 语法正确不等于语义正确

`JSON.parse` 只保证文本符合 JSON 语法，返回的对象字段可能缺失、类型不对、数值越界。模型给出的 `{ "path": 7 }` 语法正确，但 `path` 应该是字符串；直接传给 `readFile` 会得到难懂的错误，甚至触发非预期行为。

校验的顺序是：先 `typeof data === "object" && data !== null`，再逐字段检查 `typeof`、范围、枚举值，必要时用校验库。这个动作发生在“信任边界”——数据第一次从外部进入程序的地方。

:::

## 下一章

[第 12 章 函数、作用域与闭包](12-js-functions-closures.md) 会解释回调如何记住外部状态，以及为什么扩展和事件处理器能长期访问配置。
