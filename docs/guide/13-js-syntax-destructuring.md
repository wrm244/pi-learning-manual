# 第 13 章 常用语法与数据处理

## 本章目标

掌握阅读 Pi 源码最常用的语法：解构、展开、可选链、空值合并、模板字符串、数组方法、对象遍历和条件分支。目标不是背语法，而是看到一行复杂表达式能拆开理解。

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

## 自测

1. 对象解构时如何重命名字段？
2. 对象展开是深拷贝还是浅拷贝？
3. `?.` 和 `??` 分别解决什么问题？
4. `map`、`filter`、`find` 的返回值分别是什么？
5. 为什么 `every` 对空数组返回 `true` 可能导致逻辑错误？
6. 为什么用 `type` 字段判断联合类型比 `in` 更好？

## 下一章

[第 14 章 ES Modules 模块系统](14-js-modules.md) 会解释 `import`/`export`、文件扩展名、顶层 `await` 和循环依赖。
