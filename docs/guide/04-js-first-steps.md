---
title: "第 4 章 第一次写 JavaScript"
description: "能独立写出一个十几行的 Node.js 脚本，读懂变量、值、数组、对象、条件、循环和函数。这里不追求覆盖全部语法，而是建立最小可用的读写能力，让第 10 章之后的运行时、模块和异步内容有落脚点。"
---

# 第 4 章 第一次写 JavaScript

## 本章目标

能独立写出一个十几行的 Node.js 脚本，读懂变量、值、数组、对象、条件、循环和函数。这里不追求覆盖全部语法，而是建立最小可用的读写能力，让第 10 章之后的运行时、模块和异步内容有落脚点。

如果你已经能熟练写这些结构，可以快速浏览示例，然后先读[第 5 章](05-first-agent-request.md)，用一张全景图确认这些语法最终会组成什么。之后进入第 10 章补运行模型。

## 先运行一个文件

不要在浏览器控制台和 Node 文件之间来回切换。学习阶段统一使用 `.mjs` 文件，这样模块语法和 Pi 源码一致。

创建 `/tmp/js-start/hello.mjs`：

```js
const name = "Pi";

console.log(`Hello, ${name}`);
console.log("This runs in Node.js");
```

运行：

```bash
node /tmp/js-start/hello.mjs
```

输出：

```text
Hello, Pi
This runs in Node.js
```

`console.log()` 把值写到标准输出。它接受多个参数，但学习阶段优先使用一个清晰的字符串或对象。

## 变量：给值起名字

JavaScript 有两种常用变量声明：

```js
const model = "demo-model";
let messageCount = 0;

messageCount = messageCount + 1;
```

- `const` 表示变量不能再指向另一个值。
- `let` 表示之后可以重新赋值。
- 默认先用 `const`，确实需要重新赋值时再改成 `let`。

`const` 不等于对象不可修改。第 11 章会解释引用和可变性。

变量名要有含义。`x`、`data`、`temp` 在十几行脚本里还能追踪，在真实项目里会迅速失控。对比：

```js
const s = 2;             // 不清楚
const retryLimit = 2;    // 能读出用途
```

### 用“贴标签”理解变量

很多初学者会问：“`const name = "Pi"` 到底把什么存起来了？”一个好用的心智模型是：值是一个东西，`name` 是贴在它上面的标签。

- `const name = "Pi";` 做好一张标签，贴上就不能撕下来贴到别的东西上。
- `let count = 0;` 这张标签可以撕下来，重新贴到另一个值上。
- `count = count + 1;` 不是改了数字 `0` 本身，而是把 `count` 这张标签移到新算出来的 `1` 上。

所以“`const` 不能修改”的准确说法是：**绑定不能重新指向另一个值**。如果标签贴着的是一个对象，你仍然可以改这个对象里面的字段，因为改的是东西本身，不是标签。第 11 章会用引用把这个模型讲精确。

这个模型还能解释一个常见报错：`const x; x = 1;` 会失败，因为标签从一开始就没贴东西；而 `let x; x = 1;` 合法，因为空白标签允许之后再贴。

## 值的基本类型

先认识最常见的几类值：

```js
const title = "Pi manual";       // string
const retryLimit = 3;            // number
const enabled = true;            // boolean
const missing = null;            // null
const notAssigned = undefined;   // undefined

console.log(typeof title);       // string
console.log(typeof retryLimit);  // number
console.log(typeof enabled);     // boolean
```

注意几个容易混淆的点：

- `typeof null` 返回 `"object"`，这是历史遗留行为，不代表 `null` 是普通对象。
- `"3"` 是字符串，`3` 是数字。二者不要混用。
- `NaN` 的类型是 `number`，表示“不是有效数字”。用 `Number.isNaN(value)` 判断。
- `undefined` 常表示“没有提供”，`null` 常表示“明确为空”。项目内部要统一语义。

## 字符串与模板字符串

```js
const provider = "demo";
const model = "chat-1";
const label = provider + "/" + model;
const message = `model: ${label}`;

console.log(label);
console.log(message);
```

反引号字符串可以插值，也可以跨行：

```js
const prompt = `
请读取 package.json，
然后告诉我 name 字段。
`;
```

Agent 请求里经常包含多行提示词、代码和 JSON。反引号比手工拼接换行更清楚。但外部内容插入模板字符串前，仍要判断它来自哪里，不能把用户输入直接当成可信代码。

## 数组：一串有序的值

```js
const tools = ["read", "bash", "edit"];

console.log(tools[0]);       // read
console.log(tools.length);   // 3

tools.push("write");
console.log(tools);          // ["read", "bash", "edit", "write"]
```

数组索引从 `0` 开始。最后一个元素是 `tools[tools.length - 1]`。

常见操作：

```js
const numbers = [1, 2, 3, 4];

const doubled = numbers.map((value) => value * 2);
const even = numbers.filter((value) => value % 2 === 0);
const total = numbers.reduce((sum, value) => sum + value, 0);

console.log(doubled); // [2, 4, 6, 8]
console.log(even);    // [2, 4]
console.log(total);   // 10
```

`map`、`filter`、`reduce` 都接收函数。现在先会读、会改简单例子，第 12 章再解释闭包和回调。

## 对象：用字段描述一个东西

```js
const message = {
  role: "user",
  text: "读取 package.json",
  timestamp: 1710000000000,
};

console.log(message.role);
console.log(message["text"]);

message.text = "读取 README.md";
```

点号适合固定字段名，方括号适合字段名来自变量：

```js
const field = "role";
console.log(message[field]);
```

对象可以嵌套：

```js
const request = {
  model: "demo",
  messages: [
    { role: "system", text: "你是代码助手。" },
    { role: "user", text: "读取 package.json。" },
  ],
};

console.log(request.messages[1].text);
```

读嵌套字段时从左到右拆：先 `request.messages`，再取索引 `1`，最后取 `.text`。

## 条件：让程序做选择

```js
const stopReason = "toolUse";

if (stopReason === "toolUse") {
  console.log("需要执行工具");
} else if (stopReason === "stop") {
  console.log("模型给出了最终回答");
} else {
  console.log(`其他停止原因: ${stopReason}`);
}
```

比较时优先使用严格相等 `===`。`==` 会做类型转换，容易产生意外：

```js
console.log(0 == "");       // true
console.log(0 === "");      // false
```

逻辑运算：

```js
const hasKey = true;
const hasModel = true;

if (hasKey && hasModel) {
  console.log("可以发起请求");
}

if (!hasKey || !hasModel) {
  console.log("配置不完整");
}
```

- `&&`：两边都为真。
- `||`：至少一边为真。
- `!`：取反。

条件分支也可以画成流程：

```mermaid
flowchart TD
    Input["拿到 stopReason"] --> IsTool{"等于 toolUse?"}
    IsTool -->|是| RunTool["执行工具并继续循环"]
    IsTool -->|否| IsStop{"等于 stop?"}
    IsStop -->|是| Finish["结束本次 run"]
    IsStop -->|否| Other["按错误或其他停止原因处理"]
```

真实代码里不要只判断一个字符串就假设状态完整。先确认 `stopReason` 来自哪里、可能有哪些值。

## 循环：对一组数据重复处理

现代 JavaScript 更常用 `for...of`：

```js
const messages = [
  { role: "system", text: "系统提示" },
  { role: "user", text: "用户问题" },
];

for (const message of messages) {
  console.log(`${message.role}: ${message.text}`);
}
```

需要索引时：

```js
for (const [index, message] of messages.entries()) {
  console.log(index, message.role);
}
```

传统 `for` 适合需要明确控制次数或索引的场景：

```js
for (let index = 0; index < messages.length; index += 1) {
  console.log(index, messages[index].role);
}
```

遍历对象字段用 `Object.entries()`：

```js
const counts = { read: 2, bash: 1 };

for (const [name, count] of Object.entries(counts)) {
  console.log(`${name}: ${count}`);
}
```

不要在遍历数组时随意删除元素，索引会变化。需要过滤时生成新数组。

## 函数：把一段逻辑封装起来

函数声明：

```js
function formatMessage(role, text) {
  return `${role}: ${text}`;
}

console.log(formatMessage("user", "hello"));
```

箭头函数：

```js
const formatMessage = (role, text) => `${role}: ${text}`;
```

两种写法都能创建函数。本书在回调和短函数中常用箭头函数，在需要清晰命名或较复杂逻辑时使用 `function`。

几个关键点：

- `return` 把结果交给调用者；没有 `return` 时结果是 `undefined`。
- 参数是函数的输入，不要依赖函数外偶然存在的变量。
- 函数可以接收对象，便于扩展字段：

```js
function formatMessage({ role, text }) {
  return `${role}: ${text}`;
}

console.log(formatMessage({ role: "user", text: "hello" }));
```

这里参数位置上出现了 `{ role, text }`，叫解构。第 13 章会系统讲。

## 一个完整的小程序

目标：统计每个工具被调用的次数，并打印最常用的工具。

创建 `/tmp/js-start/tool-counts.mjs`：

```js
const calls = [
  { name: "read", ok: true },
  { name: "bash", ok: true },
  { name: "read", ok: false },
  { name: "edit", ok: true },
  { name: "read", ok: true },
];

function countSuccessfulCalls(items) {
  const counts = {};

  for (const item of items) {
    if (!item.ok) {
      continue;
    }

    counts[item.name] = (counts[item.name] ?? 0) + 1;
  }

  return counts;
}

function mostUsed(counts) {
  let winner = null;

  for (const [name, count] of Object.entries(counts)) {
    if (winner === null || count > winner.count) {
      winner = { name, count };
    }
  }

  return winner;
}

const counts = countSuccessfulCalls(calls);
console.log(counts);
console.log(mostUsed(counts));
```

预期输出：

```text
{ read: 2, bash: 1, edit: 1 }
{ name: 'read', count: 2 }
```

先手动追踪一次：

1. `calls` 是一个对象数组。
2. `countSuccessfulCalls` 跳过 `ok: false` 的项。
3. `counts[item.name] ?? 0` 表示字段不存在时使用 `0`。
4. `mostUsed` 遍历统计结果，保存当前最大的项。
5. 最后打印对象。

这段程序不读文件、不联网，也不调用模型，适合反复修改。试着增加 `grep` 调用，确认输出随之变化。

## 给程序装检查点：边写边验证

完整小程序看起来是一口气写出来的，实际写作时应该每隔几行就验证一次。以 `tool-counts.mjs` 为例，推荐的推进节奏是：

1. **先只写数据**：把 `calls` 数组写进去，`console.log(calls)`，确认能看到 5 条对象。
2. **再写统计骨架**：先写 `countSuccessfulCalls`，暂时直接 `return {}`，确认程序不报错。
3. **填一个分支**：只处理 `ok: true` 的情况，`console.log(counts)`，确认得到 `{ read: 1, bash: 1, edit: 1 }` 这类结果。
4. **补 `?? 0` 和 `continue`**：再跑一次，确认失败调用被跳过、新工具名不会变成 `NaN`。
5. **最后写 `mostUsed`**：先打印 `Object.entries(counts)`，看清它产出的是 `[["read", 2], ...]`，再写取最大值的循环。

每一步只需要一个 `console.log`，出错范围被限制在刚写的几行里。相反，一口气写完 30 行再运行，错误可能在任何位置，排查成本成倍增加。

另一个有用的习惯：在 `mostUsed` 的循环里临时加 `console.log(name, count, winner)`，亲眼看到 `winner` 怎么被替换。看完删掉这些日志。打印不是修复，只是观察——先写出“我预计看到什么”，再对照真实输出。

## 常见错误

### 把赋值当成比较

```js
let count = 0;
if (count = 1) {
  console.log("always runs");
}
```

`=` 是赋值，`===` 才是比较。现代编辑器和 linter 通常能提示，但初学时要知道原因。

### 访问不存在的字段

```js
const message = { role: "user" };
console.log(message.text.length);
```

`message.text` 是 `undefined`，再读 `.length` 就会抛错。先判断字段是否存在，或者使用可选链：

```js
console.log(message.text?.length ?? 0);
```

### 数组越界得到 `undefined`

```js
const items = ["a"];
console.log(items[10]); // undefined
```

访问越界不会自动报错，后续再调用字段才可能出错。读取数组前先确认索引范围。

### 修改了函数参数对象

```js
function rename(message) {
  message.role = "assistant";
  return message;
}
```

传入对象时，函数拿到的是同一个对象的引用。调用者可能看到意外修改。需要“返回一个新对象”时，显式复制字段。

### 用 `console.log` 代替调试思考

打印是观察手段，不是修复手段。每次打印前先写出你预期看到什么，再比较真实输出。否则日志越多越混乱。

## 练习

1. 把 `tool-counts.mjs` 改成同时统计成功和失败次数。
2. 增加一个 `failures` 数组，只保存失败调用。
3. 写函数 `findByName(calls, name)`，返回第一个匹配项，找不到返回 `null`。
4. 把 `mostUsed` 改成返回调用次数最高的前两项。
5. 故意把 `item.ok` 写成 `item.ok === "false"`，观察逻辑错误。

练习文件放在 `/tmp`，不要在原仓库中创建临时脚本。

## 自测

1. `const` 和 `let` 的区别是什么？
2. 字符串 `"3"` 与数字 `3` 为什么不能混用？
3. 数组索引从几开始？越界会怎样？
4. 点号和方括号访问对象字段分别适合什么场景？
5. `===` 与 `==` 的区别是什么？
6. 函数没有 `return` 时结果是什么？
7. 为什么函数修改传入对象可能影响调用者？

8. `const obj = {}; obj.x = 1;` 为什么不报错？这和“`const` 不可修改”矛盾吗？
9. 为什么推荐每写几行就 `console.log` 一次，而不是写完整个程序再运行？
### 参考答案

::: details 第 1 题 · const 与 let 的绑定差别
`const` 表示这个绑定不能再指向另一个值，`let` 表示之后可以重新赋值。`let messageCount = 0; messageCount = messageCount + 1;` 合法；把 `messageCount` 声明成 `const` 再赋值会报错。

`const` 不等于对象不可修改：`const message = { ... }; message.text = "读取 README.md"` 仍然可以，因为改的是对象内容，不是绑定本身。默认先用 `const`，确实需要重新赋值时再改成 `let`。
:::

::: details 第 2 题 · 字符串与数字不可混用
它们是不同的类型：`"3"` 是 string，`3` 是 number，`typeof` 能区分。混用会让运算结果出乎意料：`"3" + 1` 是字符串拼接，得到 `"31"`；`3 + 1` 才得到 `4`。

更隐蔽的是宽松相等：`0 == ""` 为 `true`，`0 === ""` 为 `false`。来自命令行、文件或 JSON 的值常常是字符串，读入后要显式转换（如 `Number(value)`）并校验，不能直接当数字参与计算。
:::

::: details 第 3 题 · 数组索引与越界行为
索引从 `0` 开始，`tools[0]` 是第一个元素，最后一个元素是 `tools[tools.length - 1]`。

越界读取不会抛错，而是返回 `undefined`：`const items = ["a"]; items[10]` 得到 `undefined`。真正的问题在后面——对 `undefined` 取 `.length` 或调用方法才会抛 `TypeError`。所以读数组前先确认索引范围，需要时用可选链加默认值。
:::

::: details 第 4 题 · 点号与方括号的使用场景
点号用于固定字段名，可读性好：`message.role`、`request.messages[1].text`。方括号用于字段名来自变量或运行时才知道的情况：`const field = "role"; message[field]`。含空格或特殊字符的键也只能用方括号。

嵌套读取时从左到右拆：先 `request.messages`，再取索引 `1`，最后取 `.text`。这样每一步都能单独打印检查。
:::

::: details 第 5 题 · 严格相等与宽松相等
`===` 是严格相等，不做类型转换，类型不同直接为 `false`；`==` 会先做类型转换再比较，所以 `0 == ""` 是 `true`，`0 === ""` 是 `false`。

宽松相等容易产生意外，代码里优先使用 `===` 和 `!==`。只有明确知道两边类型、且确实需要转换语义时才考虑 `==`，并写注释说明原因。
:::

::: details 第 6 题 · 函数缺省 return 的结果
返回 `undefined`。`return` 才把结果交给调用者；没有 `return`，或者只写 `return;`，都得到 `undefined`，不是 `null`。

后果常在下游暴露：`const text = format(); text.length` 会抛 `TypeError`。要么让函数明确返回所需的值，要么在调用处给默认值，例如 `text?.length ?? 0`，并用测试固定这个约定。
:::

::: details 第 7 题 · 对象按引用传递的后果
因为对象按引用传递：调用者传入的是同一个对象的引用，函数参数拿到的是这份引用，不是副本。`message.role = "assistant"` 改的就是调用者手里的那个对象，所以调用后能看到意外变化。

需要不改原对象时，显式复制字段再改：`return { ...message, role: "assistant" }`。注意浅拷贝只复制第一层，嵌套对象要逐层复制。数组同理：`map` / `filter` 生成新数组，`push` / `sort` 会修改原数组。
:::

::: details 第 8 题 · const 绑定的是标签，不是东西

`const` 保证的是绑定（标签）不再指向另一个值，不保证被绑定的对象内容不变。`const obj = {}; obj.x = 1;` 改的是对象本身，标签 `obj` 仍然贴着同一个对象，所以合法。

要完全禁止改动，需要额外手段（如 `Object.freeze`，且它只对浅层有效）。反过来，`let obj = {}; obj = { x: 1 };` 是给标签换贴一个新对象，这才是 `const` 禁止的行为。第 11 章讲引用时会把这个模型讲精确。

:::

::: details 第 9 题 · 小步验证的价值

错误范围越小，定位越快。写完 30 行再运行，报错可能来自数据、循环条件、字段名拼写或返回值中的任何一处；每写 3-5 行就打印一次，你能立刻看出“这一步之前都是对的，错就在这几行”。

具体做法：写数据时打印数据，写函数时先在函数末尾 `return {}` 看调用是否正常，再逐步填逻辑。每次验证前先写出预期输出，再对照真实输出；不一致就停下来查，不要靠堆更多日志碰运气。调试的目标是缩小嫌疑范围，不是证明自己写对了。

:::

## 下一章
[第 5 章 先看懂一次 Agent 请求](05-first-agent-request.md) 会先用一个不联网的假模型，把对象、数组、函数和工具结果串成一次完整请求。看懂流程后，再回到[第 10 章 JavaScript 运行模型](10-js-runtime.md)补底层执行顺序。
