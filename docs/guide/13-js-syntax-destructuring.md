# 第 13 章 常用语法与数据处理

## 本章目标

掌握阅读 Pi 源码最常用的语法：解构、展开、可选链、空值合并、模板字符串、数组方法、对象遍历和条件分支。目标不是背语法，而是看到一行复杂表达式能拆开理解。

## 前置知识

- 会创建对象、数组和函数。
- 理解函数参数与返回值。
- 知道 `null` 和 `undefined` 都表示“没有值”。

## 关键术语

| 术语 | 含义 |
|---|---|
| 解构 | 从对象或数组中按位置或字段名取出值 |
| 展开 | 把数组元素或对象字段铺进新容器 |
| 短路 | 左边已经能决定结果时，右边不再求值 |
| 空值合并 | 只在 `null` / `undefined` 时使用默认值 |
| 链式调用 | 前一个方法返回新值，后一个方法继续处理 |
| 标签联合 | 用共同的 `type` 字段区分不同数据分支 |

## 先别急着背语法

真实源码里，一行代码往往同时用了解构、箭头函数、`flatMap` 和条件表达式。初学时不要试图一眼看懂整行，先把它拆成几个可以单独求值的小步。

看一条 Pi 中的真实代码，位于 `packages/coding-agent/src/core/agent-session.ts`：

```ts
const toolCallIds = new Set(
  message.content.flatMap((block) =>
    block.type === "toolCall" ? [block.id] : [],
  ),
);
```

第一次看会觉得很密。按从内到外的顺序拆：

1. `message.content` 是一个内容块数组。
2. `flatMap` 对每个 `block` 调用函数。
3. 如果 `block.type` 是 `"toolCall"`，返回 `[block.id]`；否则返回空数组 `[]`。
4. `flatMap` 把每个小数组摊平一层，得到所有工具调用 ID。
5. `new Set(...)` 去掉重复 ID。

最后得到的是一个集合，后续可以用 `toolCallIds.has(id)` 判断某个 `toolResult` 是否对应已知工具调用。

这条链里没有“高级魔法”，只是五个小动作连在一起。读复杂表达式时，先问：每一步的输入和输出分别是什么？

## 解构

### 对象解构

```js
const message = {
  role: "assistant",
  content: "hello",
  timestamp: 123,
};

const { role, content } = message;
```

重命名：

```js
const { content: text, role: messageRole } = message;
```

默认值：

```js
const { name = "anonymous" } = user;
```

嵌套解构：

```js
const { usage: { input, output } } = assistantMessage;
```

嵌套解构在字段可能缺失时会抛错，安全写法是分步或给默认值：

```js
const { usage } = assistantMessage;
const input = usage?.input ?? 0;
```

### 数组解构

```js
const [first, second] = items;
const [head, ...rest] = items;
```

交换变量：

```js
let a = 1;
let b = 2;
[a, b] = [b, a];
```

## 函数参数解构

```js
function render({ role, content, timestamp }) {
  return `${role}: ${content} (${timestamp})`;
}
```

带默认值：

```js
function createAgent({ model, tools = [], cwd = process.cwd() } = {}) {
  return { model, tools, cwd };
}
```

最后的 `= {}` 允许调用者不传参数。没有它时，`createAgent()` 会因为解构 `undefined` 而报错。

## 展开语法

### 数组展开

```js
const merged = [...left, ...right];
const copy = [...items];
```

### 对象展开

```js
const next = { ...state, messages: [...state.messages, message] };
```

后面的字段覆盖前面的字段：

```js
const config = { debug: false, ...userConfig };
```

对象展开是浅拷贝，不会深拷贝嵌套对象。

### 剩余属性

```js
const { password, ...safeUser } = user;
```

`safeUser` 不包含 `password`。不要把它当成安全脱敏的万能方案，因为嵌套字段仍可能包含敏感信息。

## 模板字符串

```js
const text = `Session ${id} has ${messages.length} messages`;
```

多行：

```js
const prompt = `
You are a coding agent.
Working directory: ${cwd}
`;
```

模板字符串会保留缩进和换行。拼接 system prompt 时要注意多余空白是否影响语义。

## 可选链

```js
const city = user?.profile?.address?.city;
const first = list?.[0];
const result = obj.method?.();
```

短路特性：

```js
const value = obj?.a.b; // 如果 obj 为 null，整个表达式为 undefined
```

但 `obj?.a.b` 只在 `obj` 为空时短路；如果 `obj.a` 为空，再访问 `.b` 仍会报错。需要继续加 `?.`。

## 空值合并

```js
const value = input ?? defaultValue;
```

与 `||` 的区别：

| 表达式 | 结果 |
|---|---|
| `0 || 10` | `10` |
| `0 ?? 10` | `0` |
| `""` 与 `"x"` 做 `\|\|` | `"x"` |
| `"" ?? "x"` | `""` |
| `null ?? "x"` | `"x"` |
| `undefined ?? "x"` | `"x"` |

用户配置里的 `0` 或空字符串可能合法，此时用 `??`。

## 逻辑赋值

```js
value ??= defaultValue;
value ||= fallback;
value &&= transform(value);
```

`??=` 只在 `null`/`undefined` 时赋值。读源码时不要把它和 `=` 混淆。

## 条件表达式

```js
const label = isError ? "failed" : "ok";
```

嵌套三元表达式会迅速变得难读。仓库风格通常偏好提前返回：

```js
if (!message) return;
if (message.role !== "assistant") return;
return message.content;
```

提前返回比深层 `if` 更容易读。

## 数组方法

### `map`

一对一转换，返回新数组：

```js
const roles = messages.map((message) => message.role);
```

### `filter`

筛选：

```js
const toolCalls = content.filter((block) => block.type === "toolCall");
```

### `find`

找第一个匹配项：

```js
const tool = tools.find((item) => item.name === "read");
```

没找到返回 `undefined`。不要直接访问 `.execute`，先判空。

### `some` 与 `every`

```js
const hasError = results.some((result) => result.isError);
const allDone = results.every((result) => result.terminate === true);
```

注意 `every` 对空数组返回 `true`。Pi 的“整批工具都要求终止”规则需要结合批次非空来判断。

### `reduce`

聚合：

```js
const total = usageList.reduce((sum, usage) => sum + usage.totalTokens, 0);
```

初学时不熟悉 `reduce` 可以先写循环。可读性优先于炫技。

### `flatMap`

映射后摊平一层：

```js
const blocks = messages.flatMap((message) => message.content ?? []);
```

常用于把多条消息的内容块合并成一个列表。

### `toSorted`、`toReversed`、`toSpliced`

新版本 JavaScript 提供不修改原数组的版本：

```js
const sorted = items.toSorted((a, b) => a.timestamp - b.timestamp);
```

旧代码可能用 `[...items].sort()`。两者都可，但不要误以为 `sort()` 不修改原数组。

## 对象遍历

```js
for (const [key, value] of Object.entries(config)) {
  console.log(key, value);
}
```

`Object.keys()`、`Object.values()`、`Object.entries()` 只遍历自有可枚举属性。

需要保持顺序时要注意：对象键的整数键会按数值顺序，其他键按插入顺序。不要在需要严格有序的场景依赖对象键顺序，使用数组更明确。

## `for...of` 与 `for...in`

```js
for (const message of messages) {
  // 遍历值
}

for (const key in object) {
  // 遍历键，包括继承的可枚举属性
}
```

数组和可迭代对象用 `for...of`。普通对象通常用 `Object.entries()`。不要用 `for...in` 遍历数组。

## 标签联合的判别

```js
switch (block.type) {
  case "text":
    return block.text;
  case "toolCall":
    return block.name;
  default:
    return "";
}
```

仓库规则要求用带标签的联合类型，而不是用 `"report" in entry` 猜类型。`type` 字段就是标签。

## 一个数据处理例子

```js
const messages = [
  { role: "user", content: "hi" },
  { role: "assistant", content: "hello" },
  { role: "assistant", content: "again" },
];

const assistantTexts = messages
  .filter((message) => message.role === "assistant")
  .map((message) => message.content);

console.log(assistantTexts);
```

拆解顺序：

1. `filter` 保留助手消息。
2. `map` 取出内容。
3. 返回新数组。

读复杂链式调用时，按行拆开，不要一次在脑中求值。

### 读链式调用的四步法

1. 找起点：最左边接收数据的对象是谁？
2. 找方法：每一步调用的是 `map`、`filter`、`find`，还是别的函数？
3. 写中间值：拿两三条样本数据，手动写出第一步和第二步的结果。
4. 看分支：回调里的 `if` 或三元表达式，对当前样本会走哪条路？

例如把上一节拆开，可以临时改写成：

```js
const assistantMessages = messages.filter(
  (message) => message.role === "assistant",
);
const assistantTexts = assistantMessages.map(
  (message) => message.content,
);
```

两段代码效果相同，但拆开后更容易在调试器里逐行观察。等确定逻辑正确，再合并成链式写法。

## 自测

1. 对象解构时如何重命名字段？
2. 对象展开是深拷贝还是浅拷贝？
3. `?.` 和 `??` 分别解决什么问题？
4. `map`、`filter`、`find` 的返回值分别是什么？
5. 为什么 `every` 对空数组返回 `true` 可能导致逻辑错误？
6. 为什么用 `type` 字段判断联合类型比 `in` 更好？

## 练习

1. 从 `messages` 中筛出所有 `role === "assistant"` 的消息，再提取它们是文本还是 Tool Call。
2. 用 `flatMap` 收集所有 `content` 中 `type === "text"` 的 `text` 字段。
3. 写一个 `getFirstToolCall(message)`，没有 Tool Call 时返回 `null`。
4. 把本章的 `assistantTexts` 链式写法拆成三个变量，再逐步合并回去。
5. 找一条 Pi 源码中的复杂链式调用，用“起点、方法、中间值、分支”四步写在纸上。

## 下一章

[第 14 章 ES Modules 模块系统](14-js-modules.md) 会解释 `import`/`export`、文件扩展名、顶层 `await` 和循环依赖。
