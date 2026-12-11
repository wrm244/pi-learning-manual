---
title: "第 33 章 Monorepo 构建顺序与包边界"
description: "理解 Pi 为什么必须按固定顺序构建，`src/` 与 `dist/` 各自扮演什么角色，以及如何判断一次修改会影响哪些包。"
---

# 第 33 章 Monorepo 构建顺序与包边界

## 本章目标

理解 Pi 为什么必须按固定顺序构建，`src/` 与 `dist/` 各自扮演什么角色，以及如何判断一次修改会影响哪些包。

## 前置知识

- 知道 workspace 包和包名导入。
- 理解 TypeScript 的类型检查与构建区别。
- 会读 `package.json` 的依赖字段。

## 关键术语

| 术语 | 含义 |
|---|---|
| 构建顺序 | 依赖包必须先产出可用入口，依赖它的包才能解析 |
| `src` | 开发者编写的源码目录 |
| `dist` | 构建后供其他包或发布使用的目录 |
| 包边界 | 跨包只能通过公开入口访问，不能依赖内部文件 |
| 类型检查 | 验证源码类型，不生成运行产物 |
| 增量构建 | 只重新构建受变化影响的包 |

### 构建像装配线，不是大扫除

不要把构建理解成“把所有目录编译一遍”。它是一条**按依赖顺序排列的装配线**：先造零件（基础包），再装组件（`agent`），最后总装（CLI 与示例）。

| 层次 | 例子 | 必须先构建谁 |
|---|---|---|
| 基础类型 | `ai`、`usage` | 无 |
| 领域包 | `agent` | 基础类型 |
| 应用包 | `coding-agent` | `agent` |
| 入口 | CLI、示例 | 应用包 |

这个顺序叫**拓扑顺序**。顺序错了，编译时会看到“找不到 `dist/index.d.ts`”——因为下游要读的是上游的**产物**，不是源码。

## 构建不是把所有目录编译一遍

Pi 的包之间有依赖：

```mermaid
flowchart TD
    Telemetry["telemetry"] --> Schema["schema"]
    Schema --> Chord["chord"]
    Schema --> TUI["tui"]
    Chord --> Codemode["codemode"]
    TUI --> MCP["mcp"]
    Codemode --> AI["ai"]
    MCP --> AI
    AI --> Durable["durable"]
    Durable --> Env["env"]
    Env --> Agent["agent"]
    Agent --> CodingAgent["coding-agent"]
```

这张图表达的是大致层次，不表示每个箭头都是直接依赖。准确关系看各包的 `package.json` 和构建配置。

如果先构建 `coding-agent`，它会尝试读取 `@earendil-works/pi-agent-core` 的 `dist/*.d.ts`，但 `agent` 还没构建，就会失败。

## 根构建命令

完整命令在根 `package.json` 的 `build` 字段。它的核心形式是：

```bash
cd packages/telemetry && npm run build
cd ../schema && npm run build
cd ../chord && npm run build
cd ../tui && npm run build
cd ../codemode && npm run build
cd ../mcp && npm run build
cd ../ai && npm run build
cd ../durable && npm run build
cd ../env && npm run build
cd ../agent && npm run build
cd ../coding-agent && npm run build
```

实际字段是一条连续的 `&&` 命令，任一包失败就停止。这种顺序叫拓扑顺序：被依赖的包先构建。

## src 与 dist

开发时编辑：

```text
packages/agent/src/agent.ts
```

构建后生成：

```text
packages/agent/dist/agent.js
packages/agent/dist/agent.d.ts
```

发布包的入口指向 `dist`：

```json
{
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts"
}
```

因此：

- 改源码后，运行已构建的 CLI 不会自动看到变化。
- 类型检查可以直接检查源码，不要求先构建全部包。
- 运行依赖 `dist` 的集成测试前，需要先构建。

## 构建配置为什么指向 dist

`packages/coding-agent/tsconfig.build.json` 中有类似：

```json
{
  "paths": {
    "@earendil-works/pi-agent-core": ["../agent/dist/index.d.ts"],
    "@earendil-works/pi-ai": ["../ai/dist/index.d.ts"]
  }
}
```

发布时 `coding-agent` 依赖的是已发布的 `agent` 包，而不是仓库里的 `agent/src`。用 `dist` 做构建解析，能验证真实发布边界。

根 `tsconfig.json` 则把包名指向 `src`。这是为了让编辑器、类型检查和测试能跨包查看源码。两套配置服务不同目的，不矛盾。

## 包边界

一个包只能从另一个包的公开入口导入：

```ts
import { Agent } from "@earendil-works/pi-agent-core";
```

不要：

```ts
import { Agent } from "../../agent/src/agent.ts";
```

也不要用未在 `exports` 中声明的深层路径。包边界带来：

- 明确的公共 API。
- 独立的构建和发布。
- 依赖方向可检查。
- 避免循环依赖。

如果确实需要新的公共能力，应在被依赖包的 `src/index.ts` 导出，或增加明确的 `exports` 子路径。

## 工作区与构建

`npm run build --workspace=...` 只构建一个包，不会自动构建它的依赖。第一次拉取仓库后，应先在根目录完整构建，或者按依赖顺序构建所需包。

常见流程：

```bash
npm install --ignore-scripts
npm run build
```

如果只改了文档，通常不需要构建。只改了某个包的测试，可能只需要该包源码和已有构建产物。

## check 与 build

根检查：

```bash
npm run check
```

它做格式检查、依赖检查、导入图检查、安装锁检查和 `tsc --noEmit`，不会生成 `dist/`。

构建：

```bash
npm run build
```

它生成可运行、可发布的产物。

推荐验证顺序：

1. 修改后运行 `npm run check`。
2. 需要运行已构建产物时运行 `npm run build`。
3. 运行与修改相关的测试。

不要用 `npm run build` 代替类型检查，也不要用类型检查代替实际运行。

## 源码依赖图怎么读

从一个入口开始：

```ts
// packages/coding-agent/src/index.ts
export * from "./core/sdk.ts";
```

继续看它导入了谁：

```ts
import { AgentSession } from "./core/agent-session.ts";
import { SessionManager } from "./core/session-manager.ts";
```

再跳到对应文件，看它又导入了哪些包。每遇到一个 `@earendil-works/...`，就回到该包的 `src/index.ts` 或相应模块。

推荐用 `rg` 定位符号，而不是靠目录猜测：

```bash
rg -n "export class AgentSession" packages/coding-agent/src
rg -n "createAgentSession" packages/coding-agent/src
```

## 一个修改影响哪些包

假设修改 `packages/ai/src/types.ts` 的 `Usage`：

1. `ai` 自己的测试。
2. 依赖 `Usage` 的 `agent`。
3. 依赖 `agent` 的 `coding-agent`。
4. 使用 `coding-agent` 的 `p2`、`p4` 或示例。

类型检查会帮助发现签名不兼容，但运行时行为变化仍需测试。不要只看当前文件里的编译错误。

### 改一行代码的影响清单

拿到一个修改后，按这张清单问：

1. 这个包自己的测试过了吗？
2. 哪些包直接依赖它？它们的类型检查过了吗？
3. 依赖链末端的应用（CLI、示例）需要重新构建吗？
4. 改的是源码还是 `dist/`？测试导入的是哪一份？
5. 根 `npm run check` 与 `npm run build` 是否都跑过？

`check` 只验证类型，不生成 `dist/`；`build` 才产出可运行文件。修完代码只跑 `check` 就以为“构建好了”，是最常见的误会。

## 常见构建问题

### 找不到 `dist/index.d.ts`

原因通常是依赖包没构建，或构建顺序错误。先确认：

```bash
ls packages/agent/dist/index.d.ts
```

再按根构建顺序构建。

### 修改源码后运行结果没变

你可能运行的是旧 `dist`。确认实际执行路径，重新构建对应包。

### 测试导入旧代码

某些测试从 `dist` 加载工作区包，某些测试从源码加载。看包的 Vitest 配置和测试导入方式，不能假设所有测试都读 `src`。

### 循环依赖

如果 A 导入 B，B 又导入 A，构建顺序无法满足。应把共享类型或接口下沉到更基础的包，或通过回调/依赖注入解除循环。

## 实验

1. 列出所有 workspace 名称：

```bash
node -e '
const fs=require("node:fs");
for (const dir of ["packages","apps"]) {
  for (const name of fs.readdirSync(dir)) {
    const file=`${dir}/${name}/package.json`;
    if (fs.existsSync(file)) console.log(require(`./${file}`).name);
  }
}
'
```

2. 查看 `packages/agent/package.json` 的依赖，判断它必须先构建哪些包。
3. 在 `packages/agent/src/index.ts` 找一个导出，追踪到定义文件，再找出另一个包对它的使用。

## 自测

1. 为什么构建顺序不能任意调整？
2. 根 `tsconfig` 与 `tsconfig.build.json` 为什么指向不同位置？
3. `npm run check` 为什么不生成 `dist`？
4. 什么时候可以直接导入另一个包的 `src`？为什么通常不应该？
5. 修改基础类型后，如何判断影响范围？
6. 循环依赖为什么会让构建顺序无解？
7. 改了源码但运行结果没变，最可能是什么原因？



### 参考答案

::: details 第 1 题 · 为什么必须按拓扑顺序构建
因为包之间通过**已构建的产物**解析依赖，而不是源码。以 `coding-agent` 为例，它的 `tsconfig.build.json` 把 `@earendil-works/pi-agent-core` 指向 `../agent/dist/index.d.ts`；如果先构建 `coding-agent`，`agent` 的 `dist` 还不存在，类型解析直接失败。

根 `build` 字段的实质是一条连续的 `&&` 命令（telemetry → schema → chord/tui → codemode/mcp → ai → durable → env → agent → coding-agent），任一包失败即中止。这个顺序就是拓扑顺序：被依赖者先产出可用入口，依赖者才能构建。因此不能按目录名或字母序随意调整。
:::

::: details 第 2 题 · 两套 tsconfig 的分工
两者服务不同场景，并不矛盾：

- 根 `tsconfig.json` 把包名映射到各包的 `src`，让编辑器、`tsc --noEmit` 类型检查和测试能跨包直接看到源码，改一处即可立刻获得反馈。
- `packages/coding-agent/tsconfig.build.json` 把包名映射到 `../agent/dist/index.d.ts` 等 `dist` 产物，因为发布后 `coding-agent` 依赖的是**已发布的 agent 包**，不是仓库里的 `src`。

用 `dist` 做构建解析，等于在构建期就验证真实发布边界：如果某个符号只存在于 `src` 而未从 `index.ts` 导出，构建就会暴露出来，而不是等到发版后才炸。
:::

::: details 第 3 题 · check 与 build 的产物差异
`npm run check` 做的是格式检查、依赖检查、导入图检查、安装锁检查，以及 `tsc --noEmit`。`--noEmit` 的含义是只做类型分析、不写任何文件，所以不会生成 `dist/`。

`npm run build` 才调用各包的构建脚本，产出 `dist/*.js` 与 `dist/*.d.ts`，供其他包解析和发布使用。

两者不可互相替代：类型检查通过不代表运行正确，构建成功也不代表类型边界干净。推荐顺序是先 `check`，需要跑已构建产物时再 `build`，最后跑相关测试。
:::

::: details 第 4 题 · 能否跨包导入 src
只有一种情况可以：你在**读代码**，顺着 `src/index.ts` 的导入链追踪实现。运行时和构建期都不应该跨包导入 `src`。

原因是包边界靠 `package.json` 的 `main`/`types`/`exports` 定义，公开入口才是承诺的 API。直接写 `../../agent/src/agent.ts` 会绕过 `exports` 声明，导致：依赖方向无法检查、循环依赖无法在构建顺序上暴露、发布后目标文件根本不存在，以及内部实现被外部锁死无法重构。需要新能力时，应在被依赖包的 `src/index.ts` 导出，或新增明确的 `exports` 子路径。
:::

::: details 第 5 题 · 评估一次类型改动的影响面
以修改 `packages/ai/src/types.ts` 的 `Usage` 为例，按依赖方向逐层外扩：

- `ai` 自身的测试与构建；
- 导入 `Usage` 的 `agent`；
- 依赖 `agent` 的 `coding-agent`；
- 使用 `coding-agent` 的 `p2`、`p4` 或示例。

定位手段是 `rg -n "Usage" packages/*/src`，而不是凭目录猜测。`tsc --noEmit` 能抓出签名不兼容的调用点，但字段语义变化、序列化格式变化属于运行时行为，必须补测试。重新构建时按根 `build` 的拓扑顺序进行，避免下游读到旧 `dist`。
:::

::: details 第 6 题 · 谁先谁后成了悖论

A 的构建产物依赖 B 的 `.d.ts`，B 的又依赖 A 的，拓扑排序找不到起点。强行先构建其中一个，另一个的类型声明可能还不存在，于是报“找不到模块”。

解决方向是拆出共同的第三方基础包、把共享类型下沉，或用接口/类型只在类型层打破循环——本质上是调整包边界，而不是调构建脚本顺序。

:::

::: details 第 7 题 · 跑的是旧产物

CLI 或示例通常从 `dist/` 启动，源码改动不会自动反映进去。也可能测试导入了缓存中的旧模块，或者 `exports` 指向的入口没重新生成。

按顺序排查：确认运行命令用的是源码还是 `dist/` → 重新 `npm run build` → 必要时清理 `dist/` 与缓存 → 再跑一次。

:::
## 练习

1. 按根构建命令顺序，画出 `packages/agent` 依赖的包及其前后关系。
2. 在 `packages/agent/package.json` 中找到 `exports`，说明外部能导入哪些入口。
3. 尝试从另一个包直接导入 `src/` 文件，解释为什么这不是稳定包边界。
4. 修改一个基础类型后，用依赖图列出可能需要重新构建的包。
5. 比较 `npm run check` 与 `npm run build` 的产物，确认哪个会生成 `dist/`。

## 下一章

下一章讨论安全、信任与沙箱，解释为什么“项目已信任”不等于“代码安全”。
