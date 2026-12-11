---
title: "第 31 章 TypeScript 项目与构建"
description: "理解 Pi 如何用 TypeScript 写源码、用 `tsc` 检查类型、用构建配置生成 `dist/`，并搞清“类型检查”和“运行代码”不是同一件事。"
---

# 第 31 章 TypeScript 项目与构建

## 本章目标

理解 Pi 如何用 TypeScript 写源码、用 `tsc` 检查类型、用构建配置生成 `dist/`，并搞清“类型检查”和“运行代码”不是同一件事。

## 前置知识

- 读完第 19 章，能读基本类型标注和可辨识联合。
- 知道 `package.json` 的 `scripts` 和包入口。
- 能区分源码目录和生成目录。

## 关键术语

| 术语 | 含义 |
|---|---|
| `tsconfig` | TypeScript 编译和检查的配置 |
| `noEmit` | 只检查类型，不生成 JavaScript |
| `outDir` | 构建产物输出目录，通常是 `dist/` |
| 路径别名 | 用包名或短路径指向源码或构建产物的配置 |
| 声明文件 | `.d.ts` 文件，描述外部可见的类型形状 |
| 类型擦除 | 删除类型语法，保留 JavaScript 运行时行为 |

### 三个动作：写、查、产

TypeScript 项目里最容易混的是三件事，用装修来类比：

| 动作 | 命令 | 类比 |
|---|---|---|
| 检查 | `tsc --noEmit` | 验房：只挑毛病，不改房子 |
| 构建 | `tsc` | 按图纸生产可交付的成品（`dist/`） |
| 直接运行 | `node --experimental-strip-types` / `tsx` | 现场按图纸施工，不留成品 |

本仓库根要求 Node `>=22.19.0`，可用类型剥离直接运行 `.ts`。老版本 Node 请用 `npx tsx`。

关键结论：**检查通过 ≠ 产物可用**。构建配置（`tsconfig.build.json`）指向 `dist`，根配置可能指向源码，两者职责不同。

## 三个不同动作

读 Pi 时先区分：

| 动作 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `tsc --noEmit` | 只报告类型错误，不生成文件 |
| 构建 | `tsc -p tsconfig.build.json` | 生成 `dist/*.js` 和 `.d.ts` |
| 运行 | `node dist/index.js` | 执行 JavaScript |

`npm run check` 主要是检查和格式化，不产出发布包。`npm run build` 才生成可发布的 `dist/`。

不要用“构建成功”代替测试，也不要用“测试通过”代替类型检查。

## 根 tsconfig

根 `tsconfig.json` 继承 `tsconfig.base.json`。关键选项：

```json
{
  "target": "ES2024",
  "module": "NodeNext",
  "moduleResolution": "NodeNext",
  "strict": true,
  "erasableSyntaxOnly": true,
  "verbatimModuleSyntax": true,
  "noEmit": true
}
```

逐项解释：

- `target`：生成或检查时假设的 JavaScript 语言版本。
- `module` / `moduleResolution`：按 Node 的 ESM 规则解析模块。
- `strict`：打开一组严格类型检查。
- `erasableSyntaxOnly`：只允许能直接擦除的类型语法。
- `verbatimModuleSyntax`：要求类型导入显式写成 `import type`，避免运行时误导入。
- `noEmit`：根检查配置不产出文件。

## 可擦除语法

Node 可以在不生成 JavaScript 的情况下剥离类型标注。但有些 TypeScript 语法需要编译器生成额外代码，例如：

```ts
enum Color { Red, Blue }          // 禁止
class A { constructor(public x: number) {} } // 参数属性，禁止
namespace N { export const x = 1; } // 禁止
```

Pi 要求使用可擦除写法：

```ts
type Color = "red" | "blue";

class A {
  x: number;

  constructor(x: number) {
    this.x = x;
  }
}
```

这让源码可以被 Node 的类型剥离模式直接运行，也避免源码和编译结果出现两套语义。

## import type

只用于类型的导入要写：

```ts
import type { AgentEvent } from "./types.ts";
```

需要运行时值的导入写：

```ts
import { Agent } from "@earendil-works/pi-agent-core";
```

如果把类型当普通导入，转译后可能留下一个运行时不存在的导入。`verbatimModuleSyntax` 会帮助发现这个问题。

## 路径别名

根 `tsconfig.json` 的 `paths` 把包名映射到源码：

```json
{
  "paths": {
    "@earendil-works/pi-agent-core": ["./packages/agent/src/index.ts"],
    "@earendil-works/pi-ai": ["./packages/ai/src/index.ts"]
  }
}
```

类型检查时可以解析到源码。但运行时的 Node 不会自动读 `tsconfig.paths`。因此实际运行要么使用已构建的 `dist/`，要么使用仓库提供的 source resolver，要么通过包管理器链接解析。

不要把“IDE 能跳转”误认为“Node 运行时一定能导入”。

## 构建配置

每个包通常有 `tsconfig.build.json`：

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "./dist",
    "rootDir": "./src"
  },
  "include": ["src/**/*.ts"],
  "exclude": ["node_modules", "dist"]
}
```

它和根检查配置的差别：

- 有 `outDir` 和 `rootDir`。
- 不设置 `noEmit`。
- 只包含 `src/`。
- 可能把依赖包解析到对方的 `dist/*.d.ts`。

构建配置中的 `paths` 指向依赖包的 `dist`，说明构建必须按依赖顺序进行。否则当前包会看到不存在的声明文件。

## 声明文件

`tsc` 会生成：

```text
dist/index.js       运行时 JavaScript
dist/index.d.ts     TypeScript 类型声明
dist/index.js.map   source map
```

`.d.ts` 描述公共 API 的形状。用户安装包后，编辑器通过 `types` 或 `exports.types` 找到它。

声明文件不是运行时校验。JSON 数据、工具参数和扩展输入仍需要 schema 或手工检查。

## NodeNext 与文件扩展名

在 Node ESM 中，相对导入通常要写扩展名：

```ts
import { runAgentLoop } from "./agent-loop.ts";
```

TypeScript 的 `allowImportingTsExtensions` 和 `rewriteRelativeImportExtensions` 允许源码使用 `.ts`，构建时把相对导入改写为 `.js`。阅读源码时看到 `.ts` 导入是正常的。

### 类型问题排错三问

1. **运行时能解析这个路径吗？** NodeNext 下源码写 `./helper.js`，编译后的 `dist` 里才有对应文件；写 `.ts` 在运行时找不到。
2. **构建配置包含这个文件吗？** `include`/`exclude` 写错时，`tsc --noEmit` 通过但产物缺失。
3. **这是类型还是值？** 只作类型用的导入写 `import type`，编译后不产生运行时导入，避免循环依赖和无用加载。

再强调一次：`.d.ts` 只描述形状，运行时不存在；HTTP、JSON、工具参数仍要手写校验（第 36 章）。

## 类型检查范围

根 `tsconfig.json` 的 `include` 包含：

- `packages/*/src/**/*`
- `packages/*/test/**/*`
- 部分脚本和示例。

根 `exclude` 明确排除某些生成目录、扩展示例和特定回归测试。`apps/p2` 不在根检查范围，需要单独运行：

```bash
cd apps/p2
npm run check
```

## 构建产物为什么不在源码里

`dist/` 通常是构建生成物，可能被 Git 忽略。阅读实现应看 `src/`，运行包则看 `dist/` 是否存在。

遇到“找不到模块”时先判断：

1. 依赖包是否已经构建。
2. 当前命令是否通过 workspace 链接解析。
3. `exports` 是否允许该子路径。
4. 运行的是源码还是 `dist/`。

不要通过修改 `paths` 或手工复制文件来掩盖构建顺序问题。

## 最小练习

创建临时目录：

```bash
mkdir -p /tmp/ts-lesson/src
cd /tmp/ts-lesson
npm init -y
npm install --save-dev typescript --ignore-scripts
```

写 `src/main.ts`：

```ts
type Greeting = { name: string };

function greet(value: Greeting): string {
  return `hello ${value.name}`;
}

console.log(greet({ name: "pi" }));
```

写 `tsconfig.json`：

```json
{
  "compilerOptions": {
    "target": "ES2024",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src/**/*.ts"]
}
```

运行：

```bash
npx tsc
node dist/main.js
```

然后故意把 `greet({ name: 1 })` 改成数字，观察类型检查错误。再删除类型后直接运行，理解擦除前后的差异。

## 自测

1. `noEmit` 与 `outDir` 的区别是什么？
2. 为什么构建配置要把依赖包路径指向 `dist`？
3. `import type` 解决什么问题？
4. 为什么 `.d.ts` 不能替代运行时参数校验？
5. NodeNext 下相对导入为什么需要扩展名？
6. `tsconfig.build.json` 与根 `tsconfig.json` 为什么要分开？
7. 为什么本仓库禁止用 `enum`？


### 参考答案

::: details 第 1 题 · `noEmit` 与 `outDir`
`noEmit: true` 让 tsc 只检查类型、不产出任何文件，根 `tsconfig.json` 用它做全仓类型检查。`outDir: "./dist"` 指定构建产物的输出目录，配合 `rootDir: "./src"` 由 `tsconfig.build.json` 使用，生成 `dist/*.js` 和 `.d.ts`。

所以 `tsc --noEmit` 与 `tsc -p tsconfig.build.json` 是两个动作：前者检查，后者构建。
:::

::: details 第 2 题 · 构建配置为什么指向 `dist`
构建配置里的 `paths` 指向依赖包的 `dist/*.d.ts`，是按真实发布形态解析：当前包消费的是对方的公共声明文件。这也意味着构建必须按依赖顺序进行，否则会看到不存在的声明文件。

若指向 `src`，会绕过包边界、把对方内部实现拉进类型检查，还会让构建顺序问题被掩盖。正确做法是先构建依赖，再构建当前包。
:::

::: details 第 3 题 · `import type` 的作用
类型在运行时不存在。用普通 `import { AgentEvent }` 只导入类型，转译后可能留下一个运行时不存在的导入，或意外触发模块副作用。

`import type` 明确声明这行只用于类型、可以完全擦除；`verbatimModuleSyntax` 会强制这种写法。只有需要运行时值的导入才用普通 `import`。
:::

::: details 第 4 题 · `.d.ts` 不是运行时校验
`.d.ts` 只描述编译期的类型形状，运行时没有任何检查代码。JSON 数据、工具参数、扩展输入都可能不符合声明，JavaScript 调用方也能直接绕过类型。

所以边界输入仍需 schema 或手工检查，例如 `parsePrompt` 要确认是非空字符串。类型检查通过，只代表源码里的静态使用没矛盾，不代表数据合法。
:::

::: details 第 5 题 · NodeNext 与扩展名
Node ESM 解析相对导入时按真实文件名查找，不像打包器那样自动补 `.js`。所以源码写 `./agent-loop.ts`，构建时由 `allowImportingTsExtensions` 和 `rewriteRelativeImportExtensions` 把它改写为 `.js`。

不写扩展名在 NodeNext 下会解析失败。这也是为什么在 Pi 源码里看到 `.ts` 导入是正常的。
:::

::: details 第 6 题 · 检查范围与产物范围不同

根配置通常覆盖全部源码、测试与工具脚本，目的是尽量多地发现问题、且不需要产生文件，所以常用 `noEmit`。构建配置只针对要发布的入口，设置 `outDir: dist`、`rootDir: src` 和更窄的 `include`，保证产物目录结构稳定。

混用会让 `dist/` 混入测试文件，或者构建产物路径与 `exports` 对不上——现象就是“类型检查通过，但 import 找不到 .d.ts”。

:::

::: details 第 7 题 · strip-only 的限制

本仓库依赖 Node 的类型剥离：它只擦除类型标注，不转换语法。`enum` 会生成额外的运行时对象，不能靠简单擦除实现，因此不符合 strip-only 要求。

替代方案是普通对象加联合类型：`const Level = { debug: 0, info: 1 } as const; type Level = keyof typeof Level`。既保留类型提示，又不产生运行时代码。

:::
## 练习

1. 在临时目录创建 `tsconfig.json`，分别运行 `tsc --noEmit` 和 `tsc`，比较生成物。
2. 把 `src/main.ts` 的导入改成无扩展名，观察 NodeNext 的报错。
3. 写一个 `import type`，再用运行时 `import` 导入一个值，比较构建后的文件。
4. 故意使用 `enum`，确认它不符合本仓库的 strip-only 要求，再用普通对象替代。
5. 阅读根 `tsconfig.json`，找出路径别名并追踪一个别名到真实源文件。

## 下一章

下一章讲测试：如何用 `node:test` 和 Vitest 验证行为，而不是只验证“代码能跑”。
