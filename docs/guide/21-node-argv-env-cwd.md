---
title: "第 21 章 argv、环境变量与工作目录"
description: "掌握 Node CLI 程序的三个基础输入：命令行参数、环境变量和当前工作目录。理解它们的区别后，才能读懂 `pi` 的启动参数、配置目录和项目路径解析。"
---

# 第 21 章 argv、环境变量与工作目录

## 本章目标

掌握 Node CLI 程序的三个基础输入：命令行参数、环境变量和当前工作目录。理解它们的区别后，才能读懂 `pi` 的启动参数、配置目录和项目路径解析。

## 前置知识

- 会在终端运行命令，并能传入参数。
- 知道环境变量可以在命令前临时设置。
- 理解模块中的相对路径依赖当前工作目录。

## 关键术语

| 术语 | 含义 |
|---|---|
| `argv` | 当前进程收到的参数数组，包含 Node 可执行文件和脚本路径 |
| 选项 / flag | 以 `--name` 或 `-n` 形式传入的命名参数 |
| 位置参数 | 不依附选项名、按出现顺序解释的参数 |
| 环境变量 | 父进程传给子进程的字符串键值对 |
| `cwd` | 当前工作目录，相对路径解析的起点 |
| 启动上下文 | 进程启动时决定的参数、环境和目录组合 |

### 三个来源各管什么

启动一个 Node 程序时，三样东西经常被混在一起：

| 来源 | 它是什么 | 典型的用途 | 常见坑 |
|---|---|---|---|
| `process.argv` | 启动命令拆出的参数数组 | 文件名、选项、位置参数 | `[0]` 是 node 本身，`[1]` 才是脚本 |
| `process.env` | 进程级环境变量，全是字符串 | 密钥、模式开关、端口 | `"false"` 也是真值；不要写进日志 |
| `process.cwd()` | 进程的当前工作目录 | 相对路径的基准 | 取决于你在哪个目录敲命令，不取决于脚本放在哪 |

一句话记忆：**argv 说“这次要做什么”，env 说“在什么环境里做”，cwd 说“从哪个目录开始找文件”。**

## 三个不同来源

```text
process.argv        命令行写了什么
process.env         进程启动时继承了什么环境
process.cwd()       当前进程在哪个目录工作
```

它们互不替代。CLI 参数适合单次操作；环境变量适合进程级配置；`cwd` 决定相对路径从哪里解析。

初学者最常见的错误，是把三者混成一个“配置对象”。例如用户执行：

```bash
PI_CODING_AGENT_DIR=/tmp/pi node cli.mjs --session demo
```

这里：

- `PI_CODING_AGENT_DIR` 来自环境变量，值是 `/tmp/pi`。
- `--session demo` 是命令行选项和它的值。
- 如果程序在 `/Users/river/project` 启动，`process.cwd()` 就是那个目录。

程序应该分别读取这三个来源，再显式合并成自己的配置。不要用 `process.cwd()` 猜测配置文件放在哪里，也不要让一个环境变量偷偷改变命令行参数的解析规则。

## `process.argv`

运行：

```bash
node args.mjs one --name=pi two
```

`args.mjs`：

```js
console.log(process.argv);
```

结果类似：

```text
[
  "/path/to/node",
  "/path/to/args.mjs",
  "one",
  "--name=pi",
  "two"
]
```

- `argv[0]`：Node 可执行文件。
- `argv[1]`：脚本路径。
- 后续元素才是用户参数。

不要直接假定 `argv[2]` 永远是第一个业务参数。CLI 可能在参数前解析全局选项、子命令或 `--` 分隔符。

## `--` 后面的参数

很多 CLI 用 `--` 表示“后面不再解析为工具选项”：

```bash
pi -- "解释 @file.txt"
```

具体行为以 `pi --help` 和 `packages/coding-agent/src/cli/args.ts` 为准。手动解析时，要明确 `--` 是否保留、是否作为普通文本传递。

## 参数解析不是简单 split

错误做法：

```js
const args = process.argv.slice(2);
const name = args[1];
```

用户可能写：

```bash
node app.mjs --name "two words"
node app.mjs --name=two
node app.mjs -- --not-an-option
```

稳健的 CLI 解析需要处理：

- 长选项与短选项。
- `--key value` 与 `--key=value`。
- 布尔标志。
- 重复参数。
- 未知选项。
- 值的类型转换。
- 错误提示和退出码。

Pi 没有依赖猜测，而是在 `packages/coding-agent/src/cli/args.ts` 中集中定义 `Args`、`parseArgs()` 和帮助文本。学习 CLI 时先读这个文件，而不是从 `main.ts` 里搜 `argv`。

## 位置参数与选项

```js
function collect(rest) {
  const options = {};
  const positionals = [];

  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const [key, inlineValue] = arg.slice(2).split("=");
    if (inlineValue !== undefined) {
      options[key] = inlineValue;
    } else {
      options[key] = rest[index + 1];
      index += 1;
    }
  }

  return { options, positionals };
}
```

这个示例只用于理解，不足以处理真实 CLI 的所有边界。真实项目应使用完整解析器或严格实现测试。

## `process.env`

```js
console.log(process.env.HOME);
console.log(process.env.PATH);
console.log(process.env.NODE_ENV);
```

环境变量的值总是字符串，不存在时是 `undefined`：

```js
const portText = process.env.PORT;
const port = portText === undefined ? 3000 : Number(portText);
```

不要直接使用 `Number(process.env.PORT ?? 3000)` 后假定合法。要检查 `NaN` 和范围：

```js
function parsePort(text) {
  const port = Number(text);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT 不合法: ${text}`);
  }
  return port;
}
```

布尔环境变量也没有统一标准：

```js
function isEnabled(value) {
  return value === "1" || value?.toLowerCase() === "true";
}
```

在 Pi 中可以搜索真实的布尔环境变量解析函数，观察它接受哪些形式，不要自行发明兼容规则。

## 环境变量是进程级配置

子进程默认继承父进程环境：

```js
import { spawn } from "node:child_process";

spawn("node", ["child.mjs"], {
  env: { ...process.env, LOG_LEVEL: "debug" },
  stdio: "inherit",
});
```

需要隔离时，显式构造环境对象：

```js
env: {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
}
```

不要把凭据随意传给所有子进程。环境变量会出现在子进程、诊断日志和崩溃报告中。

## Pi 的配置目录

默认配置目录是：

```text
~/.pi/agent/
```

相关环境变量由 `APP_NAME` 推导。默认应用名是 `pi`，因此常见变量是：

```text
PI_CODING_AGENT_DIR
PI_CODING_AGENT_SESSION_DIR
```

源码在 `packages/coding-agent/src/config.ts`：

```ts
export const ENV_AGENT_DIR = `${APP_NAME.toUpperCase()}_CODING_AGENT_DIR`;
export const ENV_SESSION_DIR = `${APP_NAME.toUpperCase()}_CODING_AGENT_SESSION_DIR`;

export function getAgentDir(): string {
  const envDir = process.env[ENV_AGENT_DIR];
  if (envDir) {
    return expandTildePath(envDir);
  }
  return getHomeAgentDir();
}
```

重要细节：不要把这些路径缓存到模块级常量。`--agent-dir` 可能在启动后设置环境变量。如果模块加载时缓存了旧的 `~/.pi/agent`，同一次运行会混用两个配置目录。

## `process.cwd()`

```js
console.log(process.cwd());
```

相对路径从当前工作目录解析：

```js
import { readFile } from "node:fs/promises";

await readFile("package.json", "utf8");
```

实际读取的是：

```text
<process.cwd()>/package.json
```

不是脚本文件所在目录。两者经常不同：

```bash
cd /tmp
node /project/tools/check.mjs
```

此时 `process.cwd()` 是 `/tmp`，脚本路径是 `/project/tools/check.mjs`。

## 从脚本位置定位资源

ESM 中：

```js
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const assetPath = join(here, "data.json");
```

这适合脚本同目录资源。Pi 的 `packages/coding-agent` 要求通过 `src/config.ts` 中的 helper 定位包资源，而不是到处直接使用 `__dirname`，因为同一个代码可能运行在源码目录、npm 安装目录或独立二进制中。

## 切换工作目录

```js
process.chdir("/tmp/project");
```

切换后，`process.cwd()` 和所有相对路径解析都会改变。服务器和长期运行的 Agent 不应随意切换全局工作目录，因为并发任务会相互影响。需要指定目录时，优先把 `cwd` 作为参数传给文件 API 或子进程 API。

```js
await readFile(join(projectDir, "README.md"), "utf8");
spawn("git", ["status"], { cwd: projectDir });
```

## 实验：打印启动上下文

```js
console.log({
  cwd: process.cwd(),
  argv: process.argv.slice(2),
  agentDir: process.env.PI_CODING_AGENT_DIR,
  sessionDir: process.env.PI_CODING_AGENT_SESSION_DIR,
});
```

分别从不同目录运行：

```bash
node /tmp/context.mjs --demo
cd /tmp && node /tmp/context.mjs --demo
PI_CODING_AGENT_DIR=/tmp/pi-profile node /tmp/context.mjs
```

### 启动上下文排查清单

命令行工具出现“读不到文件 / 配不上密钥”时，按这个顺序打印：

1. `process.argv`：确认参数有没有被 shell 吞掉、有没有引号问题。
2. `process.cwd()`：确认相对路径的基准目录，而不是你以为的目录。
3. `import.meta.url` → `fileURLToPath`：确认脚本真实位置，资源文件应相对它定位。
4. 只打印 `process.env` 的**键名**（不是值），确认所需的键存在。
5. 检查配置目录 helper（如 `getAgentDir()`）是否被覆盖，且是否在每次使用时重新计算。

第 4 条是安全红线：环境变量常放 API Key，完整打印等于把密钥写进日志。

## 自测

1. `process.argv[0]`、`[1]`、`[2]` 分别是什么？
2. 环境变量的值是什么类型？
3. `process.cwd()` 与脚本目录为什么可能不同？
4. 为什么不建议长期运行的服务调用 `process.chdir()`？
5. Pi 为什么要求每次读取 `getAgentDir()`，而不是缓存配置路径？
6. `--` 分隔符在参数解析里有什么用？
7. 为什么判断布尔开关不能写 `process.env.DEBUG === true`？


### 参考答案

::: details 第 1 题 · argv 三个固定位置
`argv[0]` 是 Node 可执行文件的路径，`argv[1]` 是脚本路径，`argv[2]` 是第一个用户参数。因为 Node 自己和脚本各占一个位置，用户参数要从 `process.argv.slice(2)` 开始取。

但 `argv[2]` 不一定是业务参数：CLI 可能在它前面解析全局选项、子命令或 `--` 分隔符。这正是 Pi 在 `packages/coding-agent/src/cli/args.ts` 里集中定义 `Args` 与 `parseArgs()` 的原因，不要用下标猜。
:::

::: details 第 2 题 · 环境变量的类型
`process.env` 的值永远是字符串；变量不存在时是 `undefined`，不是空字符串。

所以读取后必须显式转换并校验：`Number(...)` 之后要检查 `Number.isInteger` 和范围，否则 `PORT=abc` 会变成 `NaN` 被静默使用。布尔变量没有统一标准，`"1"`、`"true"` 都有人用，Pi 里的做法是先搜真实的解析函数再跟随，不要自创兼容规则。
:::

::: details 第 3 题 · cwd 与脚本目录
`process.cwd()` 是进程的工作目录，由启动目录决定，还会被 `chdir` 改变；脚本目录是文件自己所在的位置。执行 `cd /tmp && node /project/tools/check.mjs` 时 cwd 是 `/tmp`，脚本在 `/project/tools`，两者不同。

相对路径一律按 cwd 解析，因此 `readFile("package.json")` 读的是 `<cwd>/package.json`。要定位脚本旁边的资源，得用 `dirname(fileURLToPath(import.meta.url))` 再加 `join`。
:::

::: details 第 4 题 · 长期服务为何不能 chdir
`chdir` 修改的是整个进程的全局状态，之后所有相对路径解析都会跟着变。服务器或长期运行的 Agent 会并发处理多个任务，一个任务切换目录会让其他任务读到错的路径，而且很难复现。

替代方案是把目录当成参数显式传下去：`readFile(join(projectDir, "README.md"))`、`spawn("git", ["status"], { cwd: projectDir })`，让每个调用自带作用域，而不是依赖全局隐式状态。
:::

::: details 第 5 题 · 为什么不缓存配置目录
`--agent-dir` 参数可能在进程启动之后才设置环境变量。`getAgentDir()` 每次调用都读取 `process.env[ENV_AGENT_DIR]` 并做 `expandTildePath`，所以设置之后立即生效。

如果在模块加载时就把路径缓存进模块级常量，那一刻读到的还是默认的 `~/.pi/agent`，同一次运行就会混用两个配置目录：一半文件写进新目录、一半写进旧目录。代价只是一次环境变量读取，没有必要冒这个风险。
:::

::: details 第 6 题 · 让后面的参数原样透传

`--` 之后的参数不再被本程序当选项解析。比如 `node cli.mjs -- --verbose file.txt`，`--verbose` 会作为普通位置参数传给下游命令或工具，而不是触发本程序的 verbose 开关。

这在包装外部命令时尤其重要：否则用户输入里以 `-` 开头的文件名会被误认成选项。

:::

::: details 第 7 题 · 环境变量没有布尔类型

`process.env` 的每个值都是字符串（或 `undefined`）。`process.env.DEBUG === true` 永远为 `false`，因为字符串 `"true"` 不等于布尔 `true`。

正确写法是 `process.env.DEBUG === "1"` 或 `=== "true"`；同时区分 `undefined`（没设置）与 `""`（设置了空字符串）。直接写 `if (process.env.DEBUG)` 也有坑：`DEBUG=false` 是字符串，依然为真。

:::
## 练习

1. 打印 `process.argv`，分别以 `node args.mjs`、`node args.mjs a b` 和 `node args.mjs --name=pi` 运行。
2. 实现一个最小解析器，支持 `--name value` 和 `--name=value`，遇到未知选项时报错。
3. 从两个不同目录运行同一个脚本，比较 `process.cwd()` 和 `import.meta.url`。
4. 用临时环境变量覆盖一个默认配置，再恢复原值，确保测试之间不串环境。
5. 解释为什么长期服务不应随意调用 `process.chdir()`，并给出一个替代方案。

下一章：[第 22 章 文件系统 fs](22-node-fs.md)。
