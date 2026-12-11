---
title: "第 3 章 终端、命令与读代码的起步方法"
description: "会打开终端、读懂一条命令、看清报错，并知道如何在陌生仓库中找一个符号。你不需要先成为 Linux 专家，但必须能分清“程序”“参数”“工作目录”“退出码”和“标准错误”，否则后面的 Node.js 示例很容易卡在环境问题上。"
---

# 第 3 章 终端、命令与读代码的起步方法

## 本章目标

会打开终端、读懂一条命令、看清报错，并知道如何在陌生仓库中找一个符号。你不需要先成为 Linux 专家，但必须能分清“程序”“参数”“工作目录”“退出码”和“标准错误”，否则后面的 Node.js 示例很容易卡在环境问题上。

## 先看一个真实场景

假设你写了 `/tmp/demo/app.mjs`，里面要读取同目录的 `config.json`：

```js
import { readFile } from "node:fs/promises";

const text = await readFile("./config.json", "utf8");
console.log(text);
```

在 `/tmp/demo` 中运行成功：

```bash
cd /tmp/demo
node app.mjs
```

换一个目录运行：

```bash
cd /tmp
node /tmp/demo/app.mjs
```

可能得到：

```text
Error: ENOENT: no such file or directory, open './config.json'
```

代码没有变，文件也存在。变化的是**工作目录**。`./config.json` 是相对于当前工作目录解析的，不是相对于 `app.mjs` 所在目录解析的。

这个例子包含了本章最重要的三个概念：

- 程序从哪里启动。
- 它继承了什么工作目录和环境变量。
- 出错时怎样从报错和退出码判断原因。

## 终端、Shell 和进程

终端是一个输入输出窗口。Shell 是解释你输入命令的程序，macOS 默认常见的是 `zsh`。你按下回车后，Shell 大致做这些事：

```mermaid
flowchart LR
    Line["读取一行命令"] --> Split["按空格和引号拆成参数"]
    Split --> Find["通过 PATH 找到可执行程序"]
    Find --> Spawn["创建子进程"]
    Spawn --> Run["传入 argv、env、cwd"]
    Run --> Output["转发 stdout / stderr"]
    Output --> Exit["获得退出码"]
```

例如：

```bash
node --version
```

- `node` 是程序名。
- `--version` 是一个参数。
- Shell 会去 `PATH` 中寻找 `node`。
- Node 进程继承当前目录和环境变量。
- 运行结束后，Shell 得到一个退出码。

Shell 自己不是 JavaScript。它不懂 `const`，也不执行你的 `.mjs`。它只负责启动 `node`，然后把 Node 的输出显示出来。

## 一条命令的五个部分
### 用“点菜”理解 Shell 做了什么

把终端想象成餐厅：你（用户）在点菜单上写一行字，Shell 是服务员，厨房里的厨师是程序。服务员不炒菜，他只负责把你的话拆清楚、送到正确的窗口、把菜端回来，并记下这单成没成功。

对应到 `node --version` 这行命令：

| 餐厅里的角色 | 终端里的东西 | 你可以怎么验证 |
|---|---|---|
| 点菜单上的一句话 | 你输入的整行命令 | 按回车前慢一点，看清每个词 |
| 服务员拆菜名和备注 | Shell 按空格/引号拆成参数 | `node -e 'console.log(process.argv)'` 看程序实际收到什么 |
| 找到做这道菜的窗口 | 通过 `PATH` 找到 `node` 可执行文件 | `which node`、`echo "$PATH"` |
| 厨房拿到的小票 | `argv`、`env`、`cwd` 传给新进程 | 脚本里 `console.log(process.argv, process.cwd())` |
| 端出来的菜 | stdout 正常输出、stderr 诊断信息 | `> out.txt` 只接走 stdout |
| 这单成功还是失败 | 退出码，`0` 成功、非 `0` 失败 | `echo $?` |

记住一句：Shell 只负责“启动和转交”，真正执行 JavaScript 的是 Node 进程。所以 `command not found` 是服务员的错（找不到程序），`ENOENT` 是厨房的错（路径上没那个文件），`TypeError` 才是菜谱（你的代码）写错了。分不清这三层，排错就会变成乱试。


看一条更完整的命令：

```bash
node --trace-warnings scripts/check.mjs --format json
```

| 部分 | 示例 | 含义 |
|---|---|---|
| 程序 | `node` | 要启动的可执行文件 |
| Node 选项 | `--trace-warnings` | 交给 Node 本身的选项 |
| 脚本 | `scripts/check.mjs` | 要运行的文件 |
| 脚本参数 | `--format json` | 放在脚本后面的参数，通常进入 `process.argv` |
| 环境 | `cwd`、`PATH`、环境变量 | 由启动它的 Shell 提供 |

对脚本来说，`process.argv` 不是“所有单词的数组”这么简单。第一个元素通常是 Node 可执行文件，第二个元素是脚本路径，后面的才是脚本参数：

```js
console.log(process.argv);
```

```bash
node /tmp/show-argv.mjs --format json
```

大致输出：

```js
[
  "/path/to/node",
  "/tmp/show-argv.mjs",
  "--format",
  "json"
]
```

真实项目里不要直接把 `process.argv[2]` 当成“参数一定存在”。用户可能没有传，也可能传了空字符串。参数解析和校验会在第 21 章展开。

## 空格、引号与转义

Shell 先拆分命令，再交给程序。空格通常是分隔符，所以带空格的路径要加引号：

```bash
node "/Users/river/My Projects/demo.mjs"
```

单引号和双引号在不同 Shell 中的展开规则不完全一样。学习阶段先遵守两条规则：

1. 路径有空格时，用双引号包住完整路径。
2. 不要把一整段多行 JavaScript 硬塞进 `bash -c` 或 `node -e`。把脚本写到临时文件，运行，改完再删。

例如，不要这样写一段难以排查的长命令：

```bash
node -e "const a=...几十行...; console.log(a)"
```

写成文件更容易定位行号：

```bash
cat > /tmp/try.mjs <<'EOF'
const value = 1 + 2;
console.log(value);
EOF
node /tmp/try.mjs
```

这里使用带引号的 `'EOF'`，表示让 Shell 原样写入内容，不展开变量。用完可以删除 `/tmp/try.mjs`。

## stdout、stderr 与退出码

程序有三条常见输出通道：

| 通道 | 用途 | Node 中常见写法 |
|---|---|---|
| 标准输出 stdout | 正常结果、机器可读数据 | `console.log()`、`process.stdout.write()` |
| 标准错误 stderr | 警告、诊断、错误 | `console.error()`、`process.stderr.write()` |
| 退出码 | 成功或失败的简短状态 | `0` 成功，非 `0` 失败 |

创建 `/tmp/io-demo.mjs`：

```js
console.log("normal output");
console.error("diagnostic message");
process.exitCode = 2;
```

运行：

```bash
node /tmp/io-demo.mjs
echo $?
```

你会先看到两行输出，然后看到退出码 `2`。`$?` 是 Shell 对“上一条命令退出码”的变量。

为什么要把正常数据和诊断信息分开？因为管道和脚本可能只读取 stdout。比如：

```bash
node /tmp/io-demo.mjs > /tmp/out.txt
```

这条命令只把 stdout 写入文件，stderr 仍然显示在终端。这样日志和错误不会被混进机器要解析的 JSON。

Agent 的 RPC 模式尤其依赖这条原则：协议数据走 stdout，诊断信息走 stderr。把调试文本随便打印到 stdout，可能破坏 JSONL 协议。

## 管道、重定向和 `&&`

管道把左边程序的 stdout 交给右边程序的 stdin：

```bash
rg -n "agent_settled" packages/coding-agent/src | head
```

这不是“head 读取了文件”，而是 `rg` 把匹配结果写到 stdout，`head` 从 stdin 读取前几行。

重定向把输出写到文件：

```bash
node /tmp/io-demo.mjs > /tmp/out.txt 2> /tmp/err.txt
```

- `>` 会覆盖文件。
- `>>` 会追加。
- `2>` 重定向 stderr。
- `2>&1` 把 stderr 合流到 stdout。合并后要小心：错误文本可能破坏准备交给程序解析的 JSON。

串联多个命令时，区分 `&&` 和 `;`：

```bash
# 前一条成功才执行后一条
npm run check && npm run build

# 不管前一条结果，都继续执行
npm run check ; echo "check finished"
```

自动化脚本通常应该使用 `&&`。否则第一步失败，后面的命令仍可能继续，最后留下更难判断的错误。

## 工作目录不是脚本目录

`process.cwd()` 返回当前工作目录。它和“脚本所在的目录”是两个概念。

创建 `/tmp/cwd-demo.mjs`：

```js
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

console.log({
  cwd: process.cwd(),
  script: fileURLToPath(import.meta.url),
  scriptDir: dirname(fileURLToPath(import.meta.url)),
});
```

分别运行：

```bash
cd /tmp && node /tmp/cwd-demo.mjs
cd / && node /tmp/cwd-demo.mjs
```

`cwd` 会变，`scriptDir` 不变。读取项目配置、定位包内资源、查找相对路径时，必须先问“这个相对路径相对于谁”。

Pi 里这类路径通常通过 `src/config.ts` 中的辅助函数解析，而不是直接依赖 `process.cwd()`。读源码时留意：哪些路径是用户工作区路径，哪些是安装包资源路径，哪些是配置目录路径。

## `PATH` 找不到命令时

如果你看到：

```text
zsh: command not found: node
```

通常不是“JavaScript 写错了”，而是 Shell 找不到 `node` 这个可执行程序。

检查：

```bash
which node
node -v
echo "$PATH"
```

如果 `which node` 没有结果，先修复 Node 安装或版本管理器配置。不要通过 `sudo` 把项目依赖安装到系统目录，也不要随意修改仓库里的可执行文件来绕过 PATH 问题。

## 从一条报错开始读

看下面这个报错：

```text
Error: ENOENT: no such file or directory, open './config.json'
    at async readConfig (file:///tmp/demo/config.mjs:8:16)
    at async main (file:///tmp/demo/app.mjs:5:3)
    at async file:///tmp/demo/app.mjs:9:1
```

不要只看最后一行，也不要只看到 `ENOENT` 就猜。按这个顺序读：

```mermaid
flowchart TD
    Message["第一行：错误类型和人类可读信息"] --> FirstFrame["第一个项目内调用栈：错误发生的最近位置"]
    FirstFrame --> Caller["继续向下：谁调用了它"]
    Caller --> Context["回到代码：输入值、cwd、参数、文件是否存在"]
    Context --> Reproduce["用最小命令复现"]
    Reproduce --> Fix["修复根因并再次运行"]
```

具体到上面的错误：

- `ENOENT` 表示路径不存在。
- `readConfig` 在 `config.mjs` 第 8 行尝试打开 `./config.json`。
- `main` 在 `app.mjs` 第 5 行调用了它。
- 最可能的问题不是你“不会读文件”，而是进程的 `cwd` 不在你预期的目录。

用最小命令验证：

```bash
pwd
ls -l ./config.json
node -e 'console.log(process.cwd())'
```

先确认事实，再改代码。不要用一个 `try/catch` 把错误吞掉，让问题从“文件找不到”变成“程序没有任何输出”。

## 用 `rg` 找代码

`rg`（ripgrep）比在编辑器里逐层点目录更适合追踪陌生项目。常用方式：

```bash
# 找符号
rg -n "agent_settled" packages/coding-agent/src

# 同时找几个相关词
rg -n "agentLoop|finishTurn|agent_end" packages/agent/src

# 只找文件路径
rg --files packages/coding-agent/src | head

# 找定义附近的行，再看上下文
rg -n -C 5 "export function buildSessionContext" packages/coding-agent/src
```

搜索结果的 `-n` 是行号，`-C 5` 是前后各显示 5 行。行号会随源码变化，记不住时搜索符号名，不要死记行号。

## 读一个函数时问五个问题

第一次打开一个源码文件，先找导出的类型和公开函数，不要从第一行读到最后一行。读到一个函数时，按下面五问做笔记：

1. **谁调用它？** 用 `rg` 找调用点。
2. **输入是什么？** 参数类型、可选值、是否来自外部。
3. **输出是什么？** 返回值、Promise、事件，还是写文件。
4. **失败怎么表示？** 抛异常、返回错误对象、发事件，还是静默重试。
5. **有什么副作用？** 网络、文件、进程、全局状态、事件订阅。

例如读到 `buildSessionProjection()`，不要先背它的内部循环。先确认：

- 传入的是 Session 的哪些 entry。
- 返回的是模型能看到的上下文，还是原始历史。
- 它是否会丢弃 UI-only 消息。
- 谁在调用它，是 Provider 请求前还是 TUI 渲染前。

这些问题能防止你把“原始 Session 历史”和“下一次模型请求看到的投影”混为一谈。

## 20 分钟练习：预测、运行、改坏、解释

使用 `/tmp/basics-lab`，不要在原仓库里创建练习文件。

### 第一步：预测

创建 `order.mjs`：

```js
console.log("A");

setTimeout(() => console.log("B"), 0);

Promise.resolve().then(() => console.log("C"));

console.log("D");
```

先写出你预计的输出顺序，不要运行。

### 第二步：运行

```bash
node /tmp/basics-lab/order.mjs
```

实际顺序是 `A`、`D`、`C`、`B`。如果你写错了，先回到第 10 章看微任务和定时器的区别，不要急着背答案。

### 第三步：改坏

把 `setTimeout` 的回调改成抛错：

```js
setTimeout(() => {
  throw new Error("timer failed");
}, 0);
```

再次运行并观察：

- 错误出现在 stdout 还是 stderr？
- 退出码是多少？
- 其他回调是否仍然执行？

### 第四步：解释

合上终端，用三句话回答：

- 同步代码为什么先完成？
- Promise 回调为什么排在定时器之前？
- 谁负责把错误写到 stderr，Node 还是 Shell？

如果你能解释这三个问题，已经具备继续读 Node 章节的基础。

## 排错速查：看到报错先做这四步

初学阶段最常见的卡点不是语法，而是环境。遇到任何异常输出，按固定顺序检查，不要凭感觉改代码：

| 现象 | 先检查什么 | 常用命令 |
|---|---|---|
| `command not found: node` | Node 是否安装、是否在 `PATH` 里 | `which node`、`node -v`、`echo "$PATH"` |
| `ENOENT: no such file or directory` | `pwd` 在哪、文件是否真存在、相对路径相对于谁 | `pwd`、`ls -l <路径>` |
| `EACCES: permission denied` | 文件权限、是否误用系统目录 | `ls -l`、`id` |
| 脚本没有任何输出 | 是否被重定向、是否提前 `process.exit()` | `echo $?`、去掉 `> out.txt` 重试 |
| JSON 解析失败 | 是否有调试文本混进 stdout | 把 `console.log` 改成 `console.error` 再看 |
| 输出顺序和预期不同 | 是否把异步回调当同步执行 | 回看第 10 章微任务与定时器 |

四步固定动作：

1. **抄下报错原文**，包括第一行错误类型和第一个项目内帧，不要只记“报错了”。
2. **确认自己在哪里**：看 `pwd`，以及脚本里 `process.cwd()` 打印出来是什么。
3. **最小化复现**：用一个只含可疑那行的临时文件，看问题是否还在。
4. **一次只改一件事**：改完立刻重跑，确认是这件事解决了问题，而不是碰巧。

这样排查的价值不只是修好眼前一个错，而是让你积累“现象 → 原因”的对应表。积累够了，读源码时看到同类报错就能直接定位。

## 常见误区

- 把“终端里能运行”误解成“代码本身没有问题”。不同 `cwd`、环境变量和 Node 版本都可能改变结果。
- 把 stdout 和 stderr 混在一起。机器读 JSON 时，调试文本会变成协议错误。
- 只看报错最后一行。先看错误类型和第一个项目内调用帧，再找调用链。
- 看到 `command not found` 就去改代码。先检查 PATH 和命令名。
- 用 `>` 重定向时不知道它会覆盖文件。重要数据先备份，或先用 `>>` 和临时目录验证。
- 在仓库根目录直接 `rm`、`mv`、`git clean`。先用 `pwd`、`ls`、`git status` 确认位置和改动。

## 自测

1. Shell、Node 进程和 JavaScript 引擎分别负责什么？
2. `process.argv[0]`、`[1]`、`[2]` 通常是什么？
3. stdout 和 stderr 分开有什么实际用途？
4. 退出码 `0` 和非 `0` 分别代表什么？
5. 为什么从不同目录运行同一脚本，`./config.json` 可能找不到？
6. `&&` 和 `;` 的区别是什么？
7. 读调用栈时，为什么先看第一个项目内帧？
8. 用 `rg` 找函数定义和找调用点，搜索词有什么不同？

9. 看到 `command not found: node` 和 `ENOENT: ... './config.json'`，分别应该先检查什么？
10. 为什么调试文本要写 stderr，而不是 stdout？
### 参考答案

::: details 第 1 题 · Shell、Node 进程与引擎分工
Shell（macOS 默认常见 `zsh`）解释你输入的命令：按空格和引号拆参数、通过 `PATH` 找到可执行程序、创建子进程、传入 `argv` / `env` / `cwd`、转发 stdout 和 stderr，最后拿到退出码。它不懂 `const`，也不执行 `.mjs`。

Node 进程是被启动的程序，提供 `process.argv`、环境变量、工作目录、文件与网络等能力。JavaScript 引擎在进程内执行代码，管理调用栈和事件循环。

三层职责不同：`command not found` 是 Shell 层的问题，`ENOENT` 是进程层（`cwd`/路径）的问题，`TypeError` 才是代码层的问题。
:::

::: details 第 2 题 · argv 三个位置的约定
`process.argv[0]` 是 Node 可执行文件路径，`argv[1]` 是脚本路径，`argv[2]` 起才是脚本参数。例如 `node /tmp/show-argv.mjs --format json` 得到 `["/path/to/node", "/tmp/show-argv.mjs", "--format", "json"]`。

真实项目不要把 `argv[2]` 当成“参数一定存在”：用户可能没传，也可能传空字符串。参数解析和校验会在第 21 章展开。
:::

::: details 第 3 题 · 两条输出通道为何要分离
管道和重定向默认只取 stdout，stderr 仍显示在终端。所以正常结果写 stdout、警告和诊断写 stderr，机器要解析的数据就不会被日志污染：`node /tmp/io-demo.mjs > /tmp/out.txt` 只把正常输出写进文件。

Agent 的 RPC 模式尤其依赖这条原则：协议数据走 stdout，诊断信息走 stderr。把调试文本打印到 stdout，客户端会把它当成 JSONL 协议的一部分，解析直接失败。
:::

::: details 第 4 题 · 退出码如何表达成功与失败
`0` 表示成功，非 `0` 表示失败，具体数值由程序决定。Shell 用 `$?` 读取上一条命令的退出码，`&&` 也依赖它：只有前一条为 0 才执行后一条。

`process.exitCode = 2` 让进程以失败结束，但不会立刻中断执行。自动化脚本应检查退出码，而不是只看有没有输出；`;` 不检查退出码，所以不适合串联有依赖的步骤。
:::

::: details 第 5 题 · 相对路径相对于谁
因为 `./config.json` 是相对当前工作目录（`process.cwd()`）解析的，不是相对脚本所在目录。在 `/tmp/demo` 中运行 `node app.mjs` 能找到文件；`cd /tmp` 后运行 `/tmp/demo/app.mjs` 就会得到 `ENOENT`。

修复方式是明确“相对于谁”：定位包内资源用 `fileURLToPath(import.meta.url)` 加 `dirname()` 算出 `scriptDir`；用户工作区路径才用 `cwd`。排查时先打印 `process.cwd()`，再用 `ls -l` 确认目标文件存在。
:::

::: details 第 6 题 · && 与分号的执行差别
`&&` 是“前一条成功才执行后一条”，`;` 是“不管前一条结果都继续”。`npm run check && npm run build` 在检查失败时不会构建；`npm run check ; echo "check finished"` 无论检查是否失败都会打印。

自动化脚本通常应使用 `&&`：否则第一步失败后后续命令仍会执行，可能留下半成品或更难判断的错误。只有“无论如何都要执行”的清理步骤才用 `;`。
:::

::: details 第 7 题 · 调用栈的阅读顺序
第一个项目内帧是错误发生的最近位置，带文件、行、列，比 `node_modules` 或 Node 内部的帧更接近你写的代码。`Error` 第一行给出错误类型和人类可读信息，例如 `ENOENT` 表示路径不存在。

读法：先看错误类型，再看第一个项目内帧（如 `config.mjs:8:16`），然后向下看谁调用了它（`app.mjs:5`），最后回到代码检查输入值、`cwd`、参数和文件是否存在，用 `pwd`、`ls` 等最小命令复现，再修根因。
:::

::: details 第 8 题 · 搜索定义与搜索调用点
找定义时把声明形式也写进搜索词，例如 `rg -n -C 5 "export function buildSessionContext"`，`-C 5` 显示前后各 5 行上下文；也可以搜 `function 名字` 或 `class 名字`。

找调用点时只搜符号名本身，例如 `rg -n "agent_settled" packages/coding-agent/src`，因为调用处通常写作 `名字(...)` 或作为字段传递，不会再出现 `export function`。行号会随源码变化，记符号名而不是行号，并先用路径缩小范围。
:::

::: details 第 9 题 · 两种“找不到”属于不同层

`command not found` 是 Shell 层：Shell 在 `PATH` 里找不到名叫 node 的可执行程序，JavaScript 代码根本还没运行。先查 `which node`、`node -v`、`echo "$PATH"`，修复安装或版本管理器配置。

`ENOENT` 是进程层：程序已经启动，但按给出的路径找不到文件。先查 `pwd`、目标文件是否真在、`./config.json` 里的 `./` 相对于当前工作目录还是脚本目录。前者改环境，后者改路径写法，不能混为一谈。

:::

::: details 第 10 题 · 调试文本为何走 stderr

管道和重定向默认只接管 stdout：`node app.mjs > out.txt` 只把 stdout 写进文件，stderr 仍显示在终端。把诊断信息放 stderr，机器读 stdout 时就不会把日志当成数据。

Pi 的 RPC 模式直接依赖这条约定：协议数据走 stdout，一行一条 JSONL；调试信息走 stderr。若把 `console.log("debug")` 写进 stdout，客户端解析 JSON 会立刻失败，而且报错看起来像“协议坏了”，很难想到是某句调试输出造成的。

:::

## 下一章

[第 4 章 第一次写 JavaScript](04-js-first-steps.md) 用完整小程序补齐变量、对象、条件和函数。接着读[第 5 章 先看懂一次 Agent 请求](05-first-agent-request.md)，先用假数据看清 Agent 的消息和工具循环。之后进入[第 10 章 JavaScript 运行模型](10-js-runtime.md)，解释这些代码在 Node 进程内部按什么顺序执行。
