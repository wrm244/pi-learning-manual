---
title: "第 14 章 ES Modules 模块系统"
description: "理解 ES Module 的导入导出、模块缓存、文件扩展名、顶层 `await`、循环依赖和包入口。Pi 是 `\"type\": \"module\"` 的 monorepo，读不懂模块关系就无法追踪调用链。"
---

# 第 14 章 ES Modules 模块系统

## 本章目标

理解 ES Module 的导入导出、模块缓存、文件扩展名、顶层 `await`、循环依赖和包入口。Pi 是 `"type": "module"` 的 monorepo，读不懂模块关系就无法追踪调用链。

## 前置知识

- 会写函数和对象。
- 知道相对路径 `./`、`../` 是什么。
- 能在 Node 中运行一个 `.mjs` 文件。

## 关键术语

| 术语 | 含义 |
|---|---|
| 模块 | 有自己作用域、可以导出和导入绑定的文件 |
| 静态导入 | 写在文件顶部的 `import`，加载前就能分析依赖 |
| 导出绑定 | 模块公开给其他模块读取的名字 |
| 模块图 | 文件之间谁依赖谁形成的有向图 |
| 顶层 `await` | 直接写在模块体最外层的 `await` |
| 再导出 | 一个模块把另一个模块的导出继续暴露出去 |

## 从两个文件开始

创建目录 `/tmp/pi-modules`：

```text
/tmp/pi-modules/
├── package.json
├── math.js
└── main.js
```

`package.json`：

```json
{
  "type": "module"
}
```

`math.js`：

```js
export const PI = 3.14159;

export function add(a, b) {
  return a + b;
}

export default function multiply(a, b) {
  return a * b;
}
```

`main.js`：

```js
import multiply, { PI, add } from "./math.js";

console.log(add(1, 2));
console.log(multiply(2, 3));
console.log(PI);
```

运行：

```bash
node main.js
```

关键点：

- `import` 路径必须带 `./` 或 `../`。
- 需要文件扩展名 `.js`。
- default 导出和 named 导出可以同时使用。

这里先建立一个关键直觉：`import` 不是普通函数调用。Node 在执行 `main.js` 的函数体之前，会先解析它依赖的模块，建立模块图，再按依赖顺序执行模块体。

```mermaid
flowchart LR
    Main["入口 main.js"] --> Parse["解析 import"]
    Parse --> Math["加载 math.js"]
    Math --> Deps["继续加载它自己的依赖"]
    Deps --> Run["从依赖叶子向入口执行模块体"]
```

如果把 `math.js` 改成：

```js
console.log("math loaded");

export const PI = 3.14159;
```

并在 `main.js` 第一行写 `console.log("main loaded")`，输出会先出现 `math loaded`，再出现 `main loaded`。不是因为 `import` 那一行“调用了”模块，而是 Node 已经先完成了依赖模块的执行。

### 把模块想成带标签的工具箱

一个 `.js` 文件被 `import` 时，Node 会把它当成一个**独立房间**：房间里的 `const`、`let`、`function` 默认不跑到外面，除非用 `export` 给某个工具贴上“可外借”标签；别的房间想用，就用 `import` 按标签来借。

| 写法 | 类比 | 在 Pi 代码里常见吗 |
|---|---|---|
| `export function foo(){}` + `import { foo } from "./x.js"` | 贴名字标签，借的人必须叫对名字 | 很常见，名字明确、易搜索 |
| `export default class X` + `import X from "./x.js"` | 房间只有一个“主工具”，借的人自己起名字 | 常见于入口文件 |
| `import * as ns from "./x.js"` | 借整个工具箱，用 `ns.foo()` 取用 | 想一次看全貌时 |
| `import type { T } from "./x.js"` | 只借图纸，不借实物；运行时不产生导入 | 纯类型依赖时 |

新手常问“为什么相对路径必须写 `./` 和扩展名”。这样记：不写 `./`，Node 会把它当 npm 包去 `node_modules` 找；不写 `.js`，ESM 不会像老 CommonJS 那样自动补扩展名。写全路径是在给 Node 精确地址，而不是让它猜。

还要记住“导入是只读绑定”：借来的名字不能重新赋值，但借来的对象内容可以变（第 11 章的值与引用）。这解释了为什么修改一个模块导出的数组，其他导入方也能看到变化。

## 命名导出与默认导出

命名导出：

```js
export const name = "pi";
export function run() {}
```

导入：

```js
import { name, run } from "./module.js";
```

默认导出：

```js
export default function extension(pi) {}
```

导入：

```js
import extension from "./extension.js";
```

Pi 扩展文件使用默认导出：

```ts
export default function (pi: ExtensionAPI) {
  // 注册扩展
}
```

加载器读取默认导出并调用它。没有默认导出，扩展不会按预期初始化。

## 重命名与命名空间

```js
import { add as sum } from "./math.js";
import * as math from "./math.js";

console.log(sum(1, 2));
console.log(math.PI);
```

命名空间对象适合一次性访问多个导出，但具体使用哪个函数不够直观。大型项目中通常优先命名导入。

## 只导入类型

TypeScript 中：

```ts
import type { AgentEvent } from "./types.ts";
```

`import type` 在编译后被移除，不产生运行时导入。仓库要求顶层导入，不使用动态类型导入。

有些项目写成：

```ts
import { type AgentEvent, agentLoop } from "./agent-loop.ts";
```

`type` 修饰符只作用于该名字。

## 导入是只读绑定

```js
import { count } from "./state.js";
count = 10; // 语法错误
```

导入的值不能被当前模块重新赋值。对象内容仍可能被修改，但这不是好的共享状态设计。

## 模块只执行一次

无论多少文件导入同一个模块，模块体只执行一次，结果被缓存：

```js
// counter.js
console.log("loaded");
export let count = 0;
```

多个导入者都只看到一次 `loaded`。这也是为什么模块级状态会在整个进程内共享。

模块级可变状态要谨慎使用。Pi 的很多状态放在 Agent、Session 或显式配置对象中，而不是散落在模块全局变量里。

## 顶层 `await`

ESM 支持模块顶层使用 `await`：

```js
const response = await fetch("http://localhost:3000/health");
export const healthy = response.ok;
```

导入这个模块的模块会等待它完成。顶层 `await` 会改变加载时序，可能拖慢启动或造成循环依赖死锁。

在库代码中，优先把异步初始化封装成显式函数：

```js
export async function createService() {
  const response = await fetch("http://localhost:3000/health");
  return { healthy: response.ok };
}
```

调用者能清楚看到初始化成本。

## 循环依赖

假设 `a.js` 导入 `b.js`，`b.js` 又导入 `a.js`：

```js
// a.js
import { b } from "./b.js";
export const a = "a";
console.log("a sees", b);

// b.js
import { a } from "./a.js";
export const b = "b";
console.log("b sees", a);
```

ESM 会建立模块图，绑定在模块执行前创建，但读取时可能仍是未初始化状态。结果可能是 `undefined` 或暂时性死区错误。

避免循环依赖的方法：

- 把共享类型移到独立 `types.ts`。
- 把共享常量移到独立模块。
- 用依赖注入代替互相导入。
- 只依赖单向分层：底层不导入上层。

## 文件扩展名与 Node 的类型剥离

在现代 Node 中，可以直接运行带类型标注的 `.ts` 文件，前提是语法可被“剥离”，不需要真正的编译。仓库要求使用可擦除语法：

- 不用 `enum`。
- 不用参数属性。
- 不用 `namespace`。
- 不用 `import =` / `export =`。

源码中的导入经常写成：

```ts
import { agentLoop } from "./agent-loop.ts";
```

保留 `.ts` 扩展名是为了 Node 能直接解析文件。不要随意改成无扩展名导入。

## 从报错判断模块问题

模块错误通常有固定形状。先判断是哪一层：

| 报错或现象 | 常见原因 | 先检查什么 |
|---|---|---|
| `Cannot use import statement outside a module` | Node 把 `.js` 当成 CommonJS | `package.json` 的 `"type": "module"`，或改用 `.mjs` |
| `ERR_MODULE_NOT_FOUND` | 路径不对，或漏了扩展名 | `./`、`../`、文件名和 `.js` / `.ts` |
| `Directory import ... is not supported` | `import` 只写到目录 | 改成具体入口文件，或使用包的 `exports` |
| `ERR_PACKAGE_PATH_NOT_EXPORTED` | 包存在，但子路径没有公开 | 查看该包的 `package.json` `exports` |
| `Cannot access ... before initialization` | 循环依赖或读取了尚未初始化的绑定 | 画出模块图，检查读取顺序与循环依赖 |

读模块错误的顺序是：先看错误码，再看是相对路径还是包名，最后检查文件是否真的执行和导出了预期名字。

## `package.json` 的模块入口

一个包通常有：

```json
{
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  }
}
```

调用者 `import { x } from "@scope/pkg"` 时，Node 根据 `exports` 解析入口。

仓库内部常用源码路径直接导入，测试或发布时可能改用构建产物。遇到“源码能找到但运行时找不到”的问题，先检查 `exports` 和 `dist`。

## workspace 导入

monorepo 中常见：

```ts
import { Type } from "@earendil-works/pi-schema";
```

这不是从网络下载，而是 npm workspace 在 `node_modules` 中建立的链接。包名解析到同仓库的 `packages/schema`。

如果新包没有正确声明依赖，类型检查或运行时会失败。依赖关系要写进对应 `package.json`，不能靠“根目录碰巧装了”。

## 动态导入

```js
const module = await import("./plugin.js");
```

动态导入适合按需加载和插件。仓库规则对源码有额外限制：不使用内联动态导入来导入类型。学习时先掌握静态导入，遇到动态导入再单独分析。

## 模块与脚本

ESM 模块有自己的作用域，顶层 `this` 是 `undefined`。传统脚本的顶层 `this` 在浏览器中是 `window`。

不要在 ESM 中期待 `__dirname` 和 `__filename`，它们不是标准 ESM 变量。Node 中用：

```js
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
```

Pi 的 `coding-agent` 更推荐通过 `src/config.ts` 中的辅助函数定位资源，避免直接依赖 `__dirname`，以兼容源码、npm 安装和独立二进制。

### 初学者模块排错清单

| 报错／现象 | 先检查什么 |
|---|---|
| `Cannot find module './foo'` | 路径漏了 `./` 或 `.js` 扩展名；文件名大小写是否一致 |
| `SyntaxError: Cannot use import statement outside a module` | `package.json` 是否写了 `"type": "module"`，或文件扩展名是不是 `.mjs` |
| `The requested module does not provide an export named 'X'` | 导出的名字拼错，或对方只提供 `default` 导出 |
| `Cannot access 'x' before initialization` | 循环依赖：两个模块互相导入，且在顶层就读取了尚未完成的绑定 |
| 模块里的日志只打印一次 | 这是正常行为：模块只执行一次，结果被缓存；重复 import 拿到同一个实例 |

排错顺序建议：先看报错里出现的文件路径，再看导入／导出的名字，最后才怀疑执行顺序。不要一上来就改 `package.json`，那往往不是原因。

## 自测

1. 命名导出和默认导出有什么区别？
2. 为什么相对导入要写 `./` 和文件扩展名？
3. 模块被多个文件导入时会执行几次？
4. 顶层 `await` 有什么风险？
5. 循环依赖为什么可能读到未初始化值？
6. `import type` 与普通 `import` 有什么区别？
7. 为什么给模块导出数组后，所有导入方都能看到后续修改？
8. `import type` 为什么不会在运行时加载模块？


### 参考答案

::: details 第 1 题 · 命名导出与默认导出
命名导出可以有多个，导入时要用相同名字，或写成 `import { add as sum }`；默认导出每个模块最多一个，导入时可以任意命名，例如 `import extension from "./extension.js"`。两者能同时存在于同一模块。Pi 扩展文件用默认导出，加载器读取并调用它，没有默认导出扩展就不会按预期初始化。
:::

::: details 第 2 题 · 相对路径与扩展名
ESM 的 `import` 是静态解析，不做 CommonJS 那样的目录和扩展名猜测，裸路径会被当成包名。因此相对模块必须写 `./` 或 `../`，并写全文件名 `.js` 或 `.ts`；源码保留 `.ts` 扩展名是为了 Node 做类型剥离后能直接解析。漏写通常得到 `ERR_MODULE_NOT_FOUND`，目录导入则报 `Directory import ... is not supported`。
:::

::: details 第 3 题 · 模块只执行一次
模块体只执行一次，结果按模块 URL 缓存。无论多少文件导入同一个模块，日志只出现一次，所有导入者共享同一份导出绑定和模块级状态。这也是模块级可变状态会在整个进程内共享的原因，所以 Pi 把状态放在 Agent、Session 或显式配置对象里，而不是散落在模块全局变量中。
:::

::: details 第 4 题 · 顶层 await 的风险
导入该模块的模块会等它完成才继续执行，加载时序被改变，启动可能变慢。若它处在循环依赖中，两个模块可能互相等待初始化而卡住。库代码更稳妥的做法是把异步初始化封装成显式的 `createService()` 之类的函数，让调用者清楚看到初始化成本，并自行决定何时 await。
:::

::: details 第 5 题 · 循环依赖的初始化
ESM 先建立模块图、在模块执行前创建绑定，再按依赖顺序执行模块体。`a.js` 与 `b.js` 互相导入时，先执行的模块会在对方 `export` 赋值之前读取，拿到未初始化的绑定，表现为 `undefined` 或 `Cannot access ... before initialization` 的暂时性死区错误。解法是抽出共享的 `types.ts`、常量模块，用依赖注入或只允许单向分层。
:::

::: details 第 6 题 · import type 的区别
`import type { AgentEvent } from "./types.ts"` 只用于类型标注，编译后被完全移除，不产生运行时导入，也不会进入模块图。普通 `import` 会在运行时真正加载并执行模块，因此可能触发副作用和加载顺序问题。混合写法 `import { type AgentEvent, agentLoop }` 中，`type` 修饰符只作用于那一个名字。
:::

::: details 第 7 题 · 只读绑定不是只读对象

`import` 导入的是绑定（名字与存储位置的关联），不能给这个绑定重新赋值（`foo = 1` 会报错），但绑定指向的对象仍可按引用修改。所以一个模块 `export const items = []`，另一个模块执行 `items.push(1)` 后，所有导入方都看到同一个数组。

想避免这种共享，可以导出函数（如 `getItems()` 返回副本）或导出不可变数据（第 11 章），让修改必须显式发生。

:::

::: details 第 8 题 · 类型在编译期被擦除

`import type` 引入的只有类型信息，编译成 JS 时这一行会被完全删掉，因此不会真正加载那个模块，也不会触发它的顶层代码和副作用。普通 `import` 则会在运行时执行模块体。

实际用途：避免仅为类型而引入重型模块或造成循环依赖；同时提醒自己——如果某个模块必须执行初始化副作用，就不能写成 `import type`。

:::
## 练习

1. 建三个文件 `app.js`、`math.js`、`config.js`，在模块体各写一条日志，先预测输出顺序再运行。
2. 把 `main.js` 的扩展名去掉，观察 Node 的报错，再把扩展名补回来。
3. 创建一个没有默认导出的模块，却用默认导入读取它，观察报错信息。
4. 写一个 `index.js`，只负责重新导出 `math.js` 的两个函数。
5. 故意制造一个循环依赖，用日志判断哪个模块先执行、哪个绑定还未初始化。

## 下一章

[第 15 章 Promise 与异步组合](15-js-promises.md) 会把异步操作从“回调地狱”讲到可组合、可取消的 Promise。
