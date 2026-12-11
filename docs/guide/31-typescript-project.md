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

## 练习

1. 在临时目录创建 `tsconfig.json`，分别运行 `tsc --noEmit` 和 `tsc`，比较生成物。
2. 把 `src/main.ts` 的导入改成无扩展名，观察 NodeNext 的报错。
3. 写一个 `import type`，再用运行时 `import` 导入一个值，比较构建后的文件。
4. 故意使用 `enum`，确认它不符合本仓库的 strip-only 要求，再用普通对象替代。
5. 阅读根 `tsconfig.json`，找出路径别名并追踪一个别名到真实源文件。

## 下一章

下一章讲测试：如何用 `node:test` 和 Vitest 验证行为，而不是只验证“代码能跑”。
