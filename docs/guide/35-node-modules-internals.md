---
title: "第 35 章 Node 模块解析与包边界"
description: "Node 项目中最难排查的问题之一，不是语法错误，而是“代码加载了另一份模块”。本章解释：`import` 和 `require` 分别怎样找文件；`package.json` 的 `type`、`main`、…"
---

# 第 35 章 Node 模块解析与包边界

## 本章目标

Node 项目中最难排查的问题之一，不是语法错误，而是“代码加载了另一份模块”。本章解释：

- `import` 和 `require` 分别怎样找文件。
- `package.json` 的 `type`、`main`、`exports` 怎样影响入口。
- 同一包为什么可能被加载两次。
- ESM 和 CommonJS 互操作时有哪些限制。
- Monorepo 中怎样避免循环依赖和隐式全局依赖。

学完你应能解释“为什么本地源码能跑，打包后却失败”，以及“为什么修改了一个文件，运行中的程序没有变化”。

## 前置知识

先读第 14 章 ES Modules、第 30 章 package.json、第 31 章 TypeScript 项目和第 33 章 Monorepo。会运行 `node file.js` 即可。

## 关键术语

| 术语 | 含义 |
|---|---|
| 模块解析 | 从说明符（specifier）找到磁盘文件的过程 |
| 说明符 | `import` 或 `require` 括号里的字符串 |
| 裸说明符 | 不带 `./` 的包名，例如 `pi-ai` |
| 相对说明符 | 以 `./` 或 `../` 开头的路径 |
| 入口 | 包的默认加载文件 |
| 导出映射 | `exports` 字段定义的允许访问路径 |
| 缓存 | 同一路径模块加载后复用实例 |

### 模块解析像查快递地址

`import` 里的字符串是**收件地址**，Node 要按规则找到实际文件：

| 地址写法 | 类型 | 怎么找 |
|---|---|---|
| `./helper.js` | 相对说明符 | 从当前文件所在目录出发，精确拼路径 |
| `lodash` / `@scope/pkg` | 裸说明符 | 沿目录树向上找 `node_modules` |
| `pkg/sub` | 子路径 | 必须被包里的 `exports` 明确公开 |
| 条件导出 | 同一包多个入口 | 按 `import`/`require`、`node`/`browser` 等条件挑选 |

ESM 下相对路径必须写完整文件名和扩展名，且不能省略 `./`；TypeScript 源码里写 `./helper.js`，是因为编译后对应的正是这个 `.js` 文件。

## 两种模块系统

Node 同时存在 CommonJS 和 ES Modules。

CommonJS：

```js
const fs = require("node:fs");
module.exports = { readConfig };
```

ESM：

```js
import { readFile } from "node:fs/promises";
export function readConfig() {}
```

判断当前 `.js` 文件使用哪种系统，看最近的 `package.json`：

```json
{
  "type": "module"
}
```

规则：

- `type: "module"` 下，`.js` 是 ESM。
- 没有 `type` 或 `type: "commonjs"` 时，`.js` 是 CommonJS。
- `.mjs` 永远是 ESM。
- `.cjs` 永远是 CommonJS。

Pi 根目录使用 `type: "module"`，所以大多数源码中的 `.ts` 文件最终按 ESM 语义组织。

## 相对说明符：必须写完整路径

CommonJS 中常见写法：

```js
const { helper } = require("./helper");
```

ESM 中通常必须写扩展名：

```js
import { helper } from "./helper.js";
```

TypeScript 源码里会写：

```ts
import { helper } from "./helper.js";
```

虽然磁盘上文件是 `helper.ts`，但编译后是 `helper.js`。写 `.ts` 扩展名通常会导致运行期找不到文件。

绝对路径导入也要写扩展名：

```js
import config from "/app/config/index.js";
```

## 裸说明符怎样解析

对于：

```js
import { createAgentSession } from "@earendil-works/pi-coding-agent";
```

Node 会从当前文件的目录开始，逐级向上查找 `node_modules`：

```text
当前目录/node_modules/@earendil-works/pi-coding-agent
父目录/node_modules/@earendil-works/pi-coding-agent
更上层/node_modules/@earendil-works/pi-coding-agent
```

找到包目录后，再看 `package.json` 的 `exports` 或 `main` 决定入口文件。

```mermaid
flowchart TD
    Import["import '@scope/pkg'"] --> Walk["向上查找 node_modules"]
    Walk --> Found{"找到包目录?"}
    Found -->|否| Error["ERR_MODULE_NOT_FOUND"]
    Found -->|是| Exports{"有 exports?"}
    Exports -->|是| Map["按 exports 映射入口"]
    Exports -->|否| Main["按 main / index 入口"]
    Map --> Load["加载目标文件"]
    Main --> Load
```

在 pnpm workspace 中，很多内部包不是复制到每个 `node_modules`，而是通过符号链接指向源码目录。因此本地修改会立刻影响所有引用方，这正是 monorepo 方便又危险的地方。

## `exports` 是包边界

一个包的 `package.json` 可能包含：

```json
{
  "name": "demo-pkg",
  "type": "module",
  "exports": {
    ".": "./dist/index.js",
    "./testing": "./dist/testing.js"
  }
}
```

这样外部只能导入：

```js
import demo from "demo-pkg";
import testing from "demo-pkg/testing";
```

不能直接访问：

```js
import internal from "demo-pkg/src/internal.js";
```

`exports` 的作用不是装饰，而是声明稳定边界。包内部文件可以重构，只要公开入口不变，外部代码无需修改。

如果包没有 `exports`，Node 会退回较旧的 `main`、`module`、`types` 和目录 `index` 规则。这些规则更容易因工具差异产生分歧。

## `import` 条件和运行时差异

`exports` 可以针对不同条件选择不同文件：

```json
{
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js",
      "require": "./dist/index.cjs"
    }
  }
}
```

含义：

- TypeScript 类型检查时读 `types`。
- ESM `import` 时读 `import`。
- CommonJS `require` 时读 `require`。

这解释了一个常见现象：`tsc` 能找到类型，运行时却加载了另一个文件。

## 同一包为什么会被加载两次

假设项目里同时存在：

```text
node_modules/foo/dist/index.js
packages/foo/dist/index.js
```

两份文件内容相同，但路径不同，Node 会把它们当成两个模块实例。后果包括：

- 单例状态出现两份。
- 事件 emitter 的监听器注册到一个实例，触发在另一个实例。
- `instanceof` 失败。
- 配置注册表初始化两次。

排查命令：

```bash
pnpm why foo
```

或打印模块路径：

```js
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
console.log(require.resolve("foo"));
```

在 ESM 中不能直接使用 `require.resolve`，所以这里通过 `createRequire` 创建一个解析函数。

## 模块缓存不是内容缓存

Node 按解析后的绝对 URL 缓存模块。第一次加载后，同一路径再次导入会复用同一个模块实例。

```js
// a.js
export const state = { count: 0 };
```

```js
// main.js
import { state as first } from "./a.js";
import { state as second } from "./a.js";

first.count += 1;
console.log(second.count); // 1
```

磁盘文件变化后，已经运行的 Node 进程不会自动重新加载 ESM 模块。想重新加载通常有几种方式：

- 使用 `--watch` 重启进程。
- 使用工具提供的 watcher。
- 启动子进程，每次执行新进程。

Pi 的扩展 reload 属于框架层重新加载，不是 Node 自动热替换任意模块。

## ESM 与 CommonJS 互操作

ESM 中可以默认导入 CommonJS：

```js
import pkg from "some-cjs-package";
```

通常得到的是 `module.exports`。命名导入能否使用，取决于 Node 的静态分析和包结构，不是所有 CommonJS 都支持。

CommonJS 中不能直接同步 `require()` ESM。旧代码常因此报错：

```text
ERR_REQUIRE_ESM
```

解决方式：

1. 改成 ESM。
2. 提供双入口。
3. 使用动态 `import()`。

本手册基础章节要求尽量使用顶层 `import`。动态导入只在插件系统、可选加载和真正需要延迟加载时使用。

### Cannot find module 五步排查

1. **文件真的存在吗？** 注意大小写——Linux 区分大小写，macOS 常常不区分。
2. **扩展名写全了吗？** ESM 的 `./helper` 不会自动补 `.js`。
3. **`exports` 公开了吗？** 没写的子路径即使文件存在也导入不了。
4. **条件匹配吗？** `require` 拿到 CJS 入口、`import` 拿到 ESM 入口，两者可能不是同一份文件。
5. **进程缓存旧模块了吗？** 改磁盘文件不会让已运行的进程自动重载。

另外记住：同一份代码若通过两条不同路径（如裸导入与相对导入）被加载，Node 会当成两个模块，各有一份缓存——单例状态因此可能重复。

## 循环依赖

两个模块互相导入时，会出现循环依赖：

```text
a.js -> b.js -> a.js
```

ESM 支持循环引用，但看到的是“尚未完全初始化的模块环境”。这可能产生 `undefined` 或暂时性死区错误。

更稳妥的结构是把共享值放到第三层：

```text
a.js ----\
          > shared.js
b.js ----/
```

运行时的装配层负责组合 `a` 和 `b`，而不是让它们彼此导入。

Pi 中常见的分层也遵循这个思路：类型在底层，运行时逻辑在中间，CLI 和 UI 在最外层装配。

## 条件导出与 Node 版本

一些包用 `engines` 声明最低 Node 版本：

```json
{
  "engines": {
    "node": ">=22.19.0"
  }
}
```

如果使用更低版本，可能不是马上报错，而是在用到新 API 时才失败。例如：`node:sqlite`、稳定化的测试 API、ESM 解析规则或 AbortSignal 组合能力都可能与版本相关。

检查当前版本：

```bash
node --version
pnpm --version
```

部署环境必须和本地验证环境一致，否则“模块能加载、API 不存在”的情况很难解释。

## 实验：观察模块解析

创建两个文件：

```js
// counter.js
export const counter = { value: 0 };
```

```js
// main.js
import { counter as first } from "./counter.js";
import { counter as second } from "./counter.js";

first.value += 1;
console.log(second.value);
console.log(import.meta.url);
```

运行：

```bash
node main.js
```

预期输出：

```text
1
file:///.../main.js
```

然后给 `counter.js` 增加一个导出，但不重启进程，观察运行中的程序不会自动变化。

## 自测

1. 如何判断一个 `.js` 文件是 ESM 还是 CommonJS？
2. 为什么 TypeScript 源码里经常写 `./helper.js` 而不是 `./helper.ts`？
3. `exports` 解决什么问题？
4. 同一包的两份路径为什么会造成单例重复？
5. ESM 修改磁盘文件后，当前 Node 进程为什么通常不重载？
6. `type: module` 字段到底改变了什么？
7. CommonJS 的 `require` 与 ESM 的 `import` 在加载时机上有什么不同？



### 参考答案

::: details 第 1 题 · 判定 .js 属于哪种模块系统
看该文件最近的 `package.json` 的 `type` 字段：

- `"type": "module"`：`.js` 按 ESM 解析。
- 没有 `type` 或 `"type": "commonjs"`：`.js` 按 CommonJS 解析。
- `.mjs` 永远是 ESM，`.cjs` 永远是 CommonJS，与 `package.json` 无关。

Pi 根目录是 `type: "module"`，所以仓库里大多数 `.ts` 源码最终按 ESM 语义组织。注意 `.js` 的判断依赖**最近的**那一层 `package.json`，子目录里另放一份就会覆盖外层规则。
:::

::: details 第 2 题 · 为什么导入写成 .js
因为 `import` 的说明符是**运行时**要解析的字符串，TS 编译器不会把它改写成 `.ts`。源码里写 `import { helper } from "./helper.js"`，编译后磁盘上正好是 `helper.js`，Node 能直接找到。

如果写成 `./helper.ts`，编译产物里仍是 `./helper.ts`，而那个文件并不存在，运行期就报找不到模块。ESM 要求相对路径和绝对路径都写完整扩展名，不能像 CommonJS 那样省略后靠 `index` 补全。这也是“本地类型检查通过、运行却失败”的常见来源。
:::

::: details 第 3 题 · exports 的作用
`exports` 是**包的公开边界声明**，不是装饰。像 `"." → ./dist/index.js`、`"./testing" → ./dist/testing.js` 这样的映射，决定了外部只能导入这两个入口，`demo-pkg/src/internal.js` 会被拒绝。

它带来三个收益：内部文件可以任意重构，只要公开入口不变，引用方无需修改；深层路径不会成为事实 API；同一入口可按条件分发（`types` / `import` / `require`）。没有 `exports` 时 Node 退回 `main`、`module`、`types` 和目录 `index` 规则，这些规则在不同工具间容易产生分歧。
:::

::: details 第 4 题 · 两份路径导致单例重复
Node 按**解析后的绝对路径**缓存模块，而不是按包名或内容。`node_modules/foo/dist/index.js` 与 `packages/foo/dist/index.js` 内容可以完全一样，但路径不同，就被当作两个独立模块实例。

后果很具体：单例状态变成两份、事件 emitter 的监听器注册在 A 却在 B 上触发、`instanceof` 判断失败、配置注册表被初始化两次。排查用 `pnpm why foo` 看谁引入了另一份，或在 ESM 中 `createRequire(import.meta.url)` 后 `require.resolve("foo")` 打印真实路径。
:::

::: details 第 5 题 · 为什么改文件后进程不重载
因为模块缓存是**路径缓存**：第一次加载后，同一绝对 URL 再次导入会直接复用已有实例，磁盘文件变化不会让 Node 重新求值该模块。ESM 也没有内置热替换机制。

要看到变化只有重启进程：`node --watch`、工具自带的 watcher，或每次启动子进程执行。至于 Pi 的扩展 reload，那是框架层重新加载，不是 Node 对任意模块的自动热更新——理解这一点，才不会把“编辑后行为没变”误判成代码 bug。
:::

::: details 第 6 题 · 决定 .js 的模块系统

`package.json` 里的 `type: module` 让本包下所有 `.js` 文件按 ESM 解析：可以用 `import`/`export`，相对导入必须带扩展名，顶层 `this` 不再是 `module.exports`。

配套的 `.cjs` 文件则强制按 CommonJS 解析；反过来 `type: commonjs`（默认）下的 `.mjs` 强制是 ESM。判断文件时先看最近的 `package.json`，不要只看后缀。

:::

::: details 第 7 题 · 同步加载 vs 静态图先建好

`require()` 是同步的：执行到那一行才去加载模块、阻塞当前线程直到完成，因此可以在条件语句里动态调用。`import` 是静态声明：模块图在执行前就构建并链接好，不能放在 `if` 里（动态场景用 `await import()`）。

两者都有缓存：同一路径的模块只求值一次。差别主要在解析时机和互操作行为，而不是“有没有缓存”。

:::
## 下一章

第 36 章讲输入校验与的错误设计。模块边界决定代码从哪里来，校验边界决定外部数据怎样变成内部可信结构。
