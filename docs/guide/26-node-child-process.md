---
title: "第 26 章 child_process 子进程"
description: "学会启动子进程、传递参数和环境、处理 stdout/stderr、退出码、信号、超时和取消。Pi 的 `bash` 工具和 RPC 客户端都依赖子进程边界。"
---

# 第 26 章 child_process 子进程

## 本章目标

学会启动子进程、传递参数和环境、处理 stdout/stderr、退出码、信号、超时和取消。Pi 的 `bash` 工具和 RPC 客户端都依赖子进程边界。

## 前置知识

- 会使用 `EventEmitter` 风格的 `.on()` 监听器。
- 理解 Promise 和 `AbortSignal` 的基本用途。
- 知道 shell 命令、标准输入、标准输出和标准错误。

## 关键术语

| 术语 | 含义 |
|---|---|
| 子进程 | 由当前进程启动的另一个操作系统进程 |
| stdin / stdout / stderr | 子进程的标准输入、标准输出、标准错误通道 |
| 退出码 | 进程正常结束时报告给父进程的整数状态 |
| 信号 | 操作系统发送给进程的异步通知，例如 `SIGTERM` |
| `spawn` | 直接启动可执行文件并交出三个标准流的 API |
| shell | 解释命令字符串、展开通配符并执行命令的程序 |

### 把子进程想成外包同事

| API | 类比 | 适合 |
|---|---|---|
| `spawn` | 长期合作，边做边汇报 | 长时间命令、大输出、流式消费 |
| `exec` | 一次性交代，干完把一沓结果带回来 | 输出很小的短命令 |
| `execFile` | 指定负责人，不经过 shell 中转 | 参数含用户输入的场景，更安全 |

`spawn` 默认把子进程输出拆成流，`exec` 把全部输出攒到一个 Buffer 字符串里，所以后者有 `maxBuffer` 上限。

`exit` 表示进程本身结束了，`close` 还要等所有 stdio 流关闭；需要确认“输出全部读完了”，应该等 `close`。

## 为什么使用子进程

子进程适合：

- 运行系统命令和开发工具。
- 把危险或可能崩溃的工作隔离到另一个进程。
- 使用不同运行时或平台能力。
- 让长任务不阻塞主进程的 JavaScript 执行。

子进程不是安全沙箱。它通常继承发起者的用户权限、环境变量和文件系统访问能力。

```mermaid
flowchart LR
    Parent["父进程<br/>Pi / Node"] -->|"spawn + argv + env + cwd"| Child["子进程<br/>bash / git / node"]
    Parent -->|"写 stdin"| Child
    Child -->|"stdout / stderr"| Parent
    Child -->|"exit code / signal"| Parent
    OS["操作系统权限"] -.->|"共同约束"| Parent
    OS -.->|"通常继承"| Child
```

这张图解释了为什么“把命令放到子进程”不等于“安全隔离”。子进程拥有自己的 PID，但通常仍以同一个用户身份访问同样的文件。

## `spawn`

```js
import { spawn } from "node:child_process";

const child = spawn("node", ["-e", "console.log('hello')"], {
  stdio: ["ignore", "pipe", "pipe"],
});

child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  process.stdout.write(chunk);
});

child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => {
  process.stderr.write(chunk);
});

child.on("error", (error) => {
  console.error("启动失败", error);
});

child.on("close", (code, signal) => {
  console.log({ code, signal });
});
```

参数使用数组：

```js
spawn("git", ["status", "--short"], { cwd: projectDir });
```

不要拼接 shell 字符串：

```js
spawn(`git status ${userInput}`, { shell: true }); // 有注入风险
```

除非确实需要 shell 语法，否则 `shell: false`。需要管道、重定向和 shell 内建命令时再显式使用 shell，并对输入做严格处理。

## `exec` 与 `execFile`

`exec` 通过 shell 运行命令并缓冲输出：

```js
import { exec } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(exec);
const { stdout } = await run("git status --short", {
  cwd: projectDir,
});
```

适合小输出、简单脚本。输出很大时可能超过 `maxBuffer`，也会把全部内容留在内存。

`execFile` 不经过 shell：

```js
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const runFile = promisify(execFile);
const { stdout } = await runFile("git", ["status", "--short"], {
  cwd: projectDir,
});
```

需要程序名加参数数组时，优先 `spawn` 或 `execFile`。

## `stdio`

```js
spawn("node", ["worker.mjs"], {
  stdio: ["ignore", "pipe", "pipe"],
});
```

三个位置分别对应：

```text
stdin  stdout  stderr
```

常见配置：

- `"ignore"`：不连接。
- `"pipe"`：通过 `.stdin`、`.stdout`、`.stderr` 访问。
- `"inherit"`：继承父进程对应流。
- `"ipc"`：建立 IPC 通道，用于 `send()`。

如果父进程向子进程 stdin 写大量数据，也要处理背压。

## 退出码与信号

```js
child.on("exit", (code, signal) => {
  // 进程本身已经退出
});

child.on("close", (code, signal) => {
  // 所有 stdio 流也已关闭，通常更适合收集最终输出
});
```

区别：

- `exit`：子进程退出时触发。
- `close`：子进程退出且 stdio 关闭后触发。

`code` 为数字表示正常退出码；被信号终止时通常为 `null`，`signal` 给出信号名，例如 `SIGTERM`。

```js
if (code !== 0) {
  throw new Error(`命令失败，退出码 ${code ?? "unknown"}，信号 ${signal ?? "none"}`);
}
```

## 超时

```js
function runWithTimeout(command, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`命令超时: ${command}`));
    }, timeoutMs);

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`命令失败: ${code ?? signal}\n${stderr}`));
      }
    });
  });
}
```

注意：

- `SIGTERM` 不保证立即杀死所有后代进程。
- 某些程序会忽略信号，可能需要升级到 `SIGKILL`。
- `shell: true` 时，被杀死的是 shell，后代可能继续运行。
- 生产实现需要进程树终止策略。

Pi 的 `packages/coding-agent/src/core/tools/bash.ts` 使用进程树终止 helper，并为超时、取消和 shell 退出分别建模，而不是只调用一次 `child.kill()`。

## 用 AbortSignal 取消

```js
const controller = new AbortController();

const child = spawn("long-task", [], {
  signal: controller.signal,
  stdio: "inherit",
});

setTimeout(() => controller.abort(), 1000);
```

`spawn` 支持 `signal`。取消后应同时处理 `error` 和 `close`，避免 Promise 永远不结束。

## 路径与环境

```js
spawn("node", ["worker.mjs"], {
  cwd: "/project",
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: "production",
  },
});
```

`cwd` 不改变父进程目录，只影响子进程。相对路径参数按 `cwd` 解析。

如果用户可控 `cwd`，要确认目标目录存在并符合权限边界。如果程序名来自用户输入，使用 allowlist，不要直接执行任意可执行文件。

## 大输出

子进程可能输出 GB 级数据。不要无条件累积：

```js
let output = "";
child.stdout.on("data", (chunk) => {
  output += chunk;
});
```

应该：

- 统一转为字符串，避免 Buffer 与字符串 `+=` 造成隐式转换。
- 设置最大大小。
- 超限后截断并说明。
- 或直接流式转发给消费者。

Pi 的工具输出有截断和输出累积器，避免一次工具调用耗尽上下文和内存。

## 一次子进程调用可能失败在哪里

排查子进程问题时，先把失败分成三个阶段：

| 阶段 | 观察点 | 典型原因 |
|---|---|---|
| 启动前 | `child.on("error")` | 可执行文件不存在、没有执行权限、`cwd` 不存在 |
| 运行中 | stdout / stderr、超时、AbortSignal | 命令参数错误、权限不足、用户取消 |
| 结束后 | `code`、`signal` | 成功、业务失败、被信号终止 |

非零 `code` 不一定表示“程序崩溃”，可能只是命令用退出码表达业务结果，例如 `git diff --exit-code`。只有 `signal` 或启动 `error` 才更接近“没能正常运行完成”。错误信息应同时带上命令、参数摘要、`code`、`signal` 和 stderr 的有限片段。

## 实验：为子进程发送输入

```js
const child = spawn("node", ["-e", `
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    process.stdout.write(chunk.toUpperCase());
  });
`], {
  stdio: ["pipe", "pipe", "inherit"],
});

child.stdout.pipe(process.stdout);
child.stdin.end("hello\\n");
```

观察 stdin、stdout 和进程关闭的先后顺序。

### 参数数组为什么能防命令注入

`spawn("git", ["log", userInput])` 里的 `userInput` 是**一个参数**，即使内容是 `; rm -rf /` 也只会被 git 当成一个奇怪的文件名。

而 `exec("git log " + userInput)` 会启动 shell 解析整条字符串，分号、反引号、`$()` 都会被执行。

结论：永远用参数数组；只有确实需要管道、通配符等 shell 能力时才用 `exec`，并自行严格白名单校验。

## 自测

1. `spawn` 和 `exec` 的主要区别是什么？
2. 为什么用参数数组比拼接 shell 字符串更安全？
3. `exit` 与 `close` 的差别是什么？
4. 杀死 shell 为什么不等于杀死所有后代进程？
5. 子进程的大输出应该如何限制？
6. 为什么 `exec` 要限制 `maxBuffer`，而 `spawn` 更擅长处理大输出？
7. 为什么 `error` 事件和 `exit` 事件要分别监听？


### 参考答案

::: details 第 1 题 · spawn 与 exec 的区别
`spawn` 直接启动可执行文件，参数是数组，stdout/stderr 以流的形式给你，不经过 shell，也不缓冲，适合长任务和大输出，代价是要自己收集输出、自己判断退出码。

`exec` 通过 shell 执行整条命令字符串，并把全部输出缓冲成字符串返回，受 `maxBuffer` 限制，适合输出很小的简单脚本。需要“程序名 + 参数数组”时优先 `spawn` 或 `execFile`，因为后者同样不经过 shell。
:::

::: details 第 2 题 · 为什么用参数数组
`spawn("git status " + userInput, { shell: true })` 会把用户输入交给 shell 重新解析：空格会切开参数，引号会改变分组，`;`、`&&`、`$(...)` 和重定向都会被执行，这就是命令注入。

数组形式由 `spawn` 直接映射到 `execve` 的参数表，每个元素就是一个 argv 项，shell 不参与，边界固定。确实需要管道、通配符或内建命令时才开 `shell: true`，并对输入做严格 allowlist。
:::

::: details 第 3 题 · exit 与 close
`exit` 在子进程本身退出时触发，此时 stdio 流里可能还有没读完的数据。`close` 在子进程退出且所有 stdio 流都关闭之后触发，所以收集最终输出应该等 `close`。

参数含义也不同：正常退出时 `code` 是数字退出码；被信号终止时 `code` 通常是 `null`，`signal` 给出信号名（例如 `SIGTERM`）。判断失败要同时看两者，`code !== 0` 也可能只是命令用退出码表达业务结果。
:::

::: details 第 4 题 · 杀死 shell 不等于杀死后代
`shell: true` 时 `spawn` 出来的是 shell 进程，真正的命令是 shell 的子进程。`child.kill("SIGTERM")` 只把信号发给 shell，shell 死掉后它的子进程可能被 init 收养并继续运行。

另外 `SIGTERM` 只是请求终止，程序可以捕获并忽略；宽限期过后往往要升级到 `SIGKILL`。所以生产实现需要进程树终止策略，而不是一次 `kill`。Pi 的 `packages/coding-agent/src/core/tools/bash.ts` 就使用进程树终止 helper，并为超时、取消和 shell 退出分别建模。
:::

::: details 第 5 题 · 限制子进程大输出
不要无条件 `output += chunk`：先 `setEncoding("utf8")` 把数据统一成字符串，避免 Buffer 与字符串相加时的隐式转换；再设一个最大字节数或字符数。

超过上限就停止累积、截断并明确说明“还有更多”，而不是静默丢弃；或者干脆不累积，把流直接转发给下游消费者。工具输出尤其要这样处理，否则一次命令就可能把内存和模型上下文同时撑爆，Pi 的工具输出累积器正是为此做截断。
:::

::: details 第 6 题 · 攒内存 vs 流式消费

`exec` 把 stdout/stderr 全部收集到内存再一次性回调，默认上限约 1MB；工具输出稍大就触发 `ERR_CHILD_PROCESS_STDIO_MAXBUFFER`，并杀掉子进程。`spawn` 以流方式持续输出，消费端可以边读边处理或写进文件，内存不随输出体积增长。

需要跑构建、测试、打印大量日志的命令，一律用 `spawn`，必要时提高 `maxBuffer` 只是缓解而非治本。

:::

::: details 第 7 题 · 失败方式不同

命令不存在、权限不足、spawn 失败会触发 `error` 事件，此时往往**不会**有 `exit`；进程正常启动并结束时才有 `exit`（带 code/signal）。

只监听 `exit` 会让“命令找不到”这类错误静默丢失；只监听 `error` 又拿不到退出码。标准写法是两者都监听，并用 `close` 确认 stdio 已全部关闭。

:::
## 练习

1. 用 `spawn` 运行 `node -e "console.log('hi')"`，分别打印 `exit` 和 `close` 的参数。
2. 启动一个不存在的命令，观察 `error` 事件而不是 `exit` 事件。
3. 给子进程发 `SIGTERM`，比较 `code` 与 `signal` 的值。
4. 用 `cwd` 让同一个相对路径命令在两个目录得到不同结果。
5. 给 bash 工具设计一个最大输出策略，说明截断后如何告诉模型“还有更多”。

## 在 Pi 中继续观察

阅读：

- `packages/coding-agent/src/core/tools/bash.ts`。
- `packages/coding-agent/src/utils/child-process.ts`。
- `packages/coding-agent/src/modes/rpc/rpc-client.ts` 如何启动 Pi 子进程、收集 stderr 和处理退出。

下一章：[第 27 章 HTTP、JSON API 与 SSE](27-node-http-sse.md)。
