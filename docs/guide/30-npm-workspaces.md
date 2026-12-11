---
title: "第 30 章 npm、package.json 与 workspaces"
description: "读懂 Pi 根目录和每个包里的 `package.json`，理解 npm workspaces 如何把多个包放进同一个仓库，以及依赖、脚本、入口和版本之间的关系。"
---

# 第 30 章 npm、package.json 与 workspaces

## 本章目标

读懂 Pi 根目录和每个包里的 `package.json`，理解 npm workspaces 如何把多个包放进同一个仓库，以及依赖、脚本、入口和版本之间的关系。

## 前置知识

- 会运行 `npm` 或从零运行 `node` 脚本。
- 知道相对导入、包名和 `node_modules` 的基本含义。
- 理解 JSON 对象的结构。

## 关键术语

| 术语 | 含义 |
|---|---|
| 包 | 一个有 `package.json`、名称、版本和入口的发布单元 |
| workspace | 根仓库统一管理的子包 |
| 依赖 | 当前包运行时需要的其他包 |
| 开发依赖 | 只在开发、检查或测试时需要的包 |
| 精确版本 | 写成 `1.2.3`，不使用 `^` 自动升级 |
| `exports` | 包公开给外部导入的子路径映射 |
| 锁文件 | 记录实际安装版本和依赖关系的文件 |

### 把 monorepo 想成一个院区

根 `package.json` 是**院办**，决定有哪些科室、统一采购哪些物资；每个 workspace 包是**科室**，有自己的职责和入口；根 `node_modules` 是**院内快递站**，把科室按包名互相连起来，也存放外部采购的依赖；锁文件是**采购台账**，记下每个物资的确切版本。

| 字段 / 文件 | 类比 | 新手常犯的错 |
|---|---|---|
| `private: true` | 院办不对外营业 | 误以为发布根包能发布所有子包 |
| `workspaces` | 科室名单 | 建了子目录却忘了登记 |
| `exports` | 科室对外窗口 | 从别的科室 `src/` 直接翻抽屉 |
| `package-lock.json` | 采购台账 | 手改版本或只提交 `node_modules` |

记住一句话：workspace 让“本地包”和“npm 上的包”用同一种方式被导入——都靠包名，不靠相对路径。

## 为什么需要包管理

一个 Node 项目通常不只有自己写的 `.js` 或 `.ts` 文件。它还会使用别人发布的库，例如：

- 终端颜色和布局。
- HTTP 客户端。
- 参数解析。
- 测试框架。

`package.json` 是项目的清单。它记录项目名称、版本、入口、脚本和依赖。npm 读取清单，把依赖安装到 `node_modules`。

Pi 不是单包项目，而是 **monorepo**：同一个 Git 仓库里放多个 npm 包。

## 根 package.json

查看根清单：

```bash
cat package.json
```

关键字段：

```json
{
  "name": "pi-monorepo",
  "private": true,
  "type": "module",
  "workspaces": ["packages/*", "apps/*"],
  "engines": {
    "node": ">=22.19.0"
  }
}
```

含义：

- `private: true`：根项目不发布到 npm。
- `type: "module"`：根目录下的 `.js` 默认按 ES Module 解释。
- `workspaces`：`packages/*` 和 `apps/*` 下的目录也是 npm 包。
- `engines.node`：项目要求 Node 22.19.0 或更新版本。

根目录的 `package-lock.json` 记录整棵依赖树。只要清单和锁文件一致，安装结果应可复现。

## workspace 包

每个 workspace 都有自己的 `package.json`：

```text
packages/ai/package.json
packages/agent/package.json
packages/coding-agent/package.json
packages/tui/package.json
```

例如 `packages/agent/package.json` 中有：

```json
{
  "name": "@earendil-works/pi-agent-core",
  "version": "1.9.1",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "dependencies": {
    "@earendil-works/pi-ai": "1.9.1",
    "@earendil-works/pi-schema": "1.9.1"
  }
}
```

`name` 是导入时使用的包名：

```ts
import { Agent } from "@earendil-works/pi-agent-core";
```

`version` 是包版本。Pi 的 workspace 包使用完全相同的版本，并通过精确版本互相依赖，而不是 `^1.9.1` 这样的范围。

## 精确版本与 semver

常见 semver 写法：

```text
1.9.1     精确版本
^1.9.1    允许 1.x，不跨 major
~1.9.1    允许 1.9.x
*         任意版本
```

普通应用可以接受一定范围。Pi 的仓库规则要求直接 registry 依赖和内部 workspace 依赖固定到精确版本。这样 CI、发布包和开发环境拿到同一份代码，避免“今天安装是 1.9.1，明天变成 1.9.2”的漂移。

安装依赖时仓库要求：

```bash
npm install --ignore-scripts
```

`--ignore-scripts` 禁止包的安装生命周期脚本自动运行。安装依赖等同于执行第三方代码，尤其是 postinstall 脚本。需要运行脚本时必须单独审查，不应默认允许。

## workspaces 如何链接

根目录执行：

```bash
npm install --ignore-scripts
```

npm 会：

1. 读取根 `workspaces`。
2. 找到每个子包的 `package.json`。
3. 把子包链接到根 `node_modules`。
4. 安装外部依赖。
5. 生成或更新锁文件。

因此 `packages/coding-agent` 导入 `@earendil-works/pi-agent-core` 时，不需要先从 npm 下载发布版；npm 会把本地 workspace 链接进去。

仓库仍会把内部依赖写成具体版本。这是发布和构建契约，不代表开发时一定从 registry 下载。

## scripts

`scripts` 是命令别名：

```json
{
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "test": "vitest --run"
  }
}
```

运行：

```bash
npm run build --workspace=@earendil-works/pi-agent-core
npm run test --workspace=@earendil-works/pi-agent-core
```

`--workspace` 可以按包名或目录选择 workspace。

根 `package.json` 的脚本可以组合多个包：

```json
{
  "scripts": {
    "build": "cd packages/telemetry && npm run build && cd ../schema && npm run build ...",
    "check": "node scripts/biome-check.mjs --write && npm run check:pinned-deps && tsc --noEmit"
  }
}
```

实际顺序比这里展示的长，完整顺序应从根清单读取，不要凭记忆复制。

## dependencies、devDependencies、peerDependencies

- `dependencies`：运行时需要的包。发布后用户安装时会一起安装。
- `devDependencies`：开发、测试、构建使用，不随运行时自动安装到用户项目。
- `peerDependencies`：要求宿主项目提供的包，常用于插件或框架适配。

判断一个 import 应写进哪个字段：

| 代码位置 | 通常字段 |
|---|---|
| `src/` 运行时代码 | `dependencies` |
| `test/`、构建脚本 | `devDependencies` |
| 由宿主提供的框架 | `peerDependencies` |

Pi 有 `check:runtime-deps`，会检查源码是否导入了未声明的运行时依赖。它不会因为“本地恰好装过”就放行。

## bin 与入口

CLI 包的 `package.json` 可能包含：

```json
{
  "bin": {
    "pi": "dist/bundle/cli.js"
  }
}
```

安装后，npm 在 `node_modules/.bin/pi` 创建可执行入口。用户运行 `pi` 时实际执行 `dist/bundle/cli.js`。

库包通常有：

```json
{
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

- `main`：传统 Node 解析入口。
- `types`：TypeScript 声明文件。
- `exports`：现代条件导出，决定哪些子路径可以被导入。

如果 `exports` 没有暴露某个子路径，即使 `dist/` 里有对应文件，也不能保证它是公共 API。

## 锁定文件

`package-lock.json` 记录每个依赖的实际版本、下载地址和完整性哈希。不要手工编辑它。

修改依赖元数据后，仓库要求：

```bash
npm install --package-lock-only --ignore-scripts
```

这会更新锁文件，但不执行安装脚本。

### 三类依赖怎么分

| 依赖类型 | 放什么东西 | 谁负责提供 |
|---|---|---|
| `dependencies` | 运行时真正要用的库 | 安装你这个包的人 |
| `devDependencies` | 构建、测试、类型检查工具 | 只在你这个仓库开发的人 |
| `peerDependencies` | 插件需要宿主提供的库 | 使用插件的宿主应用 |

判断口诀：**删掉它，发布后的包还能跑吗？** 能跑放 dev，不能跑放 dependencies；如果你写的是插件且宿主已经有这个库，放 peer。

常见错误速查：在子目录直接 `npm install` 可能生成独立的锁文件；把本地路径写成 `file:../x` 会绕过包边界；用 devDependency 放生产代码，安装方会直接报模块找不到。

## 常见错误

### 在子目录直接 npm install

在 workspace 子目录运行安装，可能生成局部 `node_modules` 和锁文件，破坏统一依赖树。优先在仓库根目录安装。

### 把本地路径当公共导入

```ts
import { Agent } from "../../agent/src/index.ts";
```

这种写法绕过包边界，也让构建顺序和发布入口失效。包之间应通过包名和导出的公共 API 连接。

### 把 devDependency 用于生产代码

本地能用不代表发布后能用。发布包不会安装 `devDependencies`。`check:runtime-deps` 会阻止这类错误。

## 实验

1. 打印根 workspace 名称：

```bash
node -e 'const p=require("./package.json"); console.log(p.workspaces)'
```

2. 查看某个包导出的入口：

```bash
node -e 'const p=require("./packages/agent/package.json"); console.log(p.exports)'
```

3. 只构建一个包：

```bash
npm run build --workspace=@earendil-works/pi-agent-core
```

## 自测

1. `private: true` 和 `workspaces` 分别解决什么问题？
2. 为什么内部依赖也要写精确版本？
3. `dependencies` 与 `devDependencies` 的边界是什么？
4. 为什么不能从另一个包的 `src/` 直接相对导入？
5. 锁文件为什么不能手工改？
6. workspace 包之间为什么用包名互相导入，而不用 `../../other/src`？
7. `npm install` 与 `npm ci` 有什么区别？


### 参考答案

::: details 第 1 题 · `private` 与 `workspaces`
`private: true` 表示根项目不发布到 npm，因为它只是聚合仓库、不是包。`workspaces: ["packages/*", "apps/*"]` 告诉 npm 这些子目录也是包，安装时统一链接到根 `node_modules`，共用一棵依赖树和一份锁文件。

没有 `workspaces`，每个子包只能各自安装、各自锁版本，monorepo 就失去了统一的依赖解析。
:::

::: details 第 2 题 · 内部依赖也用精确版本
Pi 要求内部 workspace 依赖写成 `"1.9.1"` 而不是 `"^1.9.1"`，是为了让 CI、发布包和开发环境拿到同一份代码，避免“今天安装 1.9.1、明天变成 1.9.2”的漂移。

开发时 npm 会把本地 workspace 链接进去，并不真的从 registry 下载，但清单里的精确版本仍是发布和构建契约，表达的是确定兼容，而不是范围兼容。
:::

::: details 第 3 题 · 两种依赖的边界
`dependencies` 是运行时需要的包，用户安装发布包时会一起安装；`devDependencies` 只在开发、测试、构建时需要，不会随运行时装进用户项目。

判断按代码位置：`src/` 里的运行时代码用 `dependencies`，`test/` 和构建脚本用 `devDependencies`，由宿主提供的框架用 `peerDependencies`。把 devDependency 用在生产代码里，本地能跑、发布后装不上，`check:runtime-deps` 会拦住。
:::

::: details 第 4 题 · 为什么不跨包导入 `src/`
`../../agent/src/index.ts` 这种相对导入绕过了包边界和 `exports` 公共 API，让构建顺序失效（对方可能尚未构建），发布后的包路径也不存在。

包之间应通过包名和导出的公共 API 连接，这样类型声明、构建产物和版本契约都成立。需要新能力时应扩展对方的 `exports`，而不是直接读 `src/`。
:::

::: details 第 5 题 · 锁文件为什么不能手改
锁文件记录每个依赖的实际版本、下载地址和完整性哈希，“清单 + 锁文件”一起才构成可复现安装。手工修改容易与清单不一致、丢失 integrity，下次 `npm install` 时被覆盖或产生不可信结果。

修改依赖应通过命令重算：`npm install`，或只更新锁文件的 `npm install --package-lock-only --ignore-scripts`。
:::

::: details 第 6 题 · 包名是稳定边界

相对路径把对方的内部目录结构写死在你代码里：一旦对方调整 `src/` 布局、改构建产物位置，你的导入立刻断掉。包名配合 `exports` 则把“允许使用什么”与“内部怎么组织”分开，内部重构不影响调用方。

这也是 workspace 的核心价值：发布到 npm 后用同样的包名导入，本地开发和线上运行行为一致。

:::

::: details 第 7 题 · 增量安装 vs 按台账重装

`npm install` 按 `package.json` 的范围解析并尽量复用现有 `node_modules`，可能更新锁文件；适合开发中新增依赖。`npm ci` 要求锁文件与 `package.json` 一致，先删掉整个 `node_modules` 再严格按锁文件安装。

CI 和发布前用 `npm ci`，保证“今天装的”和“上次通过的”完全一致；本地加依赖用 `npm install`。

:::
## 练习

1. 画出根 `package.json`、`packages/agent/package.json` 和 `node_modules` 之间的三层关系。
2. 找到 `workspaces` 字段，说明它为什么让子包可以互相用包名导入。
3. 比较一个 `dependencies` 和一个 `devDependencies`，判断它们在发布后是否仍需要。
4. 查看某个包的 `exports`，尝试导入一个未公开的子路径，记录错误。
5. 解释 `package-lock.json` 与 `node_modules` 的区别，以及为什么不能只保留其中一个。

## 下一章

下一章进入 TypeScript 项目配置，解释 `tsconfig`、类型检查和构建产物的区别。
