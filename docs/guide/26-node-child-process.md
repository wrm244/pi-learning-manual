# 第 26 章 child_process 子进程

## 本章目标

学会启动子进程、传递参数和环境、处理 stdout/stderr、退出码、信号、超时和取消。Pi 的 `bash` 工具和 RPC 客户端都依赖子进程边界。

## 为什么使用子进程

子进程适合：

- 运行系统命令和开发工具。
- 把危险或可能崩溃的工作隔离到另一个进程。
- 使用不同运行时或平台能力。
- 让长任务不阻塞主进程的 JavaScript 执行。

子进程不是安全沙箱。它通常继承发起者的用户权限、环境变量和文件系统访问能力。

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

## 自测

1. `spawn` 和 `exec` 的主要区别是什么？
2. 为什么用参数数组比拼接 shell 字符串更安全？
3. `exit` 与 `close` 的差别是什么？
4. 杀死 shell 为什么不等于杀死所有后代进程？
5. 子进程的大输出应该如何限制？

## 在 Pi 中继续观察

阅读：

- `packages/coding-agent/src/core/tools/bash.ts`。
- `packages/coding-agent/src/utils/child-process.ts`。
- `packages/coding-agent/src/modes/rpc/rpc-client.ts` 如何启动 Pi 子进程、收集 stderr 和处理退出。

下一章：[第 27 章 HTTP、JSON API 与 SSE](27-node-http-sse.md)。
