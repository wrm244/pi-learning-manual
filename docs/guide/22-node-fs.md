---
title: "第 22 章 文件系统 fs"
description: "掌握 Node 的文件读取、写入、追加、目录创建、错误码和资源关闭。了解同步与异步 API 的取舍，并能读懂 Pi 的 Session 文件持久化。"
---

# 第 22 章 文件系统 fs

## 本章目标

掌握 Node 的文件读取、写入、追加、目录创建、错误码和资源关闭。了解同步与异步 API 的取舍，并能读懂 Pi 的 Session 文件持久化。

## 前置知识

- 会使用 `async/await` 和 `try/catch`。
- 理解绝对路径与相对路径。
- 知道文件系统可能失败，失败不一定只有“文件不存在”一种。

## 关键术语

| 术语 | 含义 |
|---|---|
| 文件描述符 | 操作系统给打开文件分配的整数句柄 |
| 追加 | 在文件末尾写入，不截断已有内容 |
| 覆盖 | 从文件开头重新写入，可能截断旧内容 |
| 原子替换 | 先写临时文件，再用一次 rename 替换目标 |
| `ENOENT` | 文件或目录不存在的错误码 |
| `EISDIR` | 把目录当文件读取或写入时的错误码 |

### 把文件系统想成一间档案室

`fs` 的几套 API 只是**取档案的不同方式**：

| API 风格 | 类比 | 什么时候用 |
|---|---|---|
| `readFileSync` | 站在档案室门口等到拿到为止 | 启动阶段读配置；绝不要放在服务请求里 |
| `readFile` / `writeFile` 回调 | 留个电话，拿到后回电 | 老代码兼容 |
| `fs/promises` | 取号牌（Promise），拿到号牌后再做事 | 现代 async 代码首选 |
| 文件句柄 `open` | 借一把钥匙，用完必须归还 | 大文件分块读写、需要精确控制 |

句柄一定要在 `finally` 里 `close()`：异常路径上不归还钥匙，下一次打开就可能触发 `EMFILE`（打开的文件过多）。

错误码也要当成正常控制流来读：`ENOENT` 是“找不到”，`EISDIR` 是“那是目录不是文件”，`EACCES` 是“没权限”，`EEXIST` 是“已经存在”。

## 两套 API

同步 API：

```js
import { readFileSync, writeFileSync } from "node:fs";

const text = readFileSync("package.json", "utf8");
writeFileSync("/tmp/output.txt", "hello\n", "utf8");
```

Promise API：

```js
import { readFile, writeFile } from "node:fs/promises";

const text = await readFile("package.json", "utf8");
await writeFile("/tmp/output.txt", "hello\n", "utf8");
```

还有回调 API：

```js
import { readFile } from "node:fs";

readFile("package.json", "utf8", (error, text) => {
  if (error) {
    console.error(error);
    return;
  }
  console.log(text);
});
```

新代码通常使用 `node:fs/promises`；需要在进程入口快速完成初始化时可以使用同步 API，但不要在请求处理或 Agent 循环中阻塞事件循环。

## 相对路径

```js
await readFile("package.json", "utf8");
```

相对的是 `process.cwd()`。为了避免调用位置影响结果，服务器和工具通常先把目录统一为绝对路径：

```js
import { resolve } from "node:path";

const projectDir = resolve(process.cwd(), "project");
const configPath = resolve(projectDir, "config.json");
```

同时要注意路径越界。工具接收 `path` 参数时，不能只做字符串拼接，必须按产品规则限制可访问目录。

## 读取文件

```js
import { readFile } from "node:fs/promises";

try {
  const text = await readFile("/tmp/data.txt", "utf8");
  console.log(text);
} catch (error) {
  if (error.code === "ENOENT") {
    console.log("文件不存在");
  } else {
    throw error;
  }
}
```

常见错误码：

- `ENOENT`：路径不存在。
- `EACCES`：权限不足。
- `EISDIR`：把目录当文件读取。
- `ENOTDIR`：路径中某一级不是目录。
- `EEXIST`：目标已存在。

错误码属于 Node 的 `ErrnoException`。读取属性前要判断错误是否为对象，不要假定所有异常都有 `code`。

## 写入文件

```js
import { writeFile } from "node:fs/promises";

await writeFile("/tmp/note.txt", "first\n", "utf8");
```

`writeFile` 默认覆盖文件。写入前要确认这是期望行为，尤其是用户数据、Session 和配置。

追加：

```js
import { appendFile } from "node:fs/promises";

await appendFile("/tmp/events.jsonl", JSON.stringify({ type: "start" }) + "\n", "utf8");
```

追加适合日志和追加式 Session，但多个并发写入者需要明确串行化策略，否则记录可能交错。

## 目录

```js
import { mkdir } from "node:fs/promises";

await mkdir("/tmp/pi-demo/sessions", { recursive: true });
```

`recursive: true` 会创建缺失的父目录，并且目录已存在时不报错。Pi 的 `getDefaultSessionDir()` 就使用 `mkdirSync(..., { recursive: true })` 确保 Session 目录存在。

列出目录：

```js
import { readdir } from "node:fs/promises";

const names = await readdir("/tmp/pi-demo");
console.log(names);
```

需要文件类型和大小：

```js
import { readdir, stat } from "node:fs/promises";

for (const name of await readdir("/tmp/pi-demo")) {
  const info = await stat(`/tmp/pi-demo/${name}`);
  console.log(name, info.isDirectory() ? "dir" : "file", info.size);
}
```

## 删除与重命名

```js
import { rename, rm } from "node:fs/promises";

await rename("/tmp/old.txt", "/tmp/new.txt");
await rm("/tmp/new.txt", { force: true });
```

删除操作不可逆时要格外谨慎。不要对来自用户或模型的路径直接执行递归删除，必须有明确的目录边界确认。

## 原子替换

直接覆盖配置文件可能留下写了一半的文件。常见做法是写临时文件，再 rename：

```js
import { rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

async function writeAtomic(path, content) {
  const temp = `${path}.${randomUUID()}.tmp`;
  await writeFile(temp, content, "utf8");
  await rename(temp, path);
}
```

同一文件系统内 `rename` 通常提供原子替换语义。跨文件系统移动不保证，需要查平台和 API 细节。Pi 的 Session 追加写入另有自己的同步与一致性策略，不能把这个示例直接当成其实现。

## 打开文件与关闭

```js
import { open } from "node:fs/promises";

const handle = await open("/tmp/data.txt", "r");
try {
  const buffer = Buffer.alloc(1024);
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
  console.log(buffer.subarray(0, bytesRead).toString("utf8"));
} finally {
  await handle.close();
}
```

文件句柄必须在 `finally` 中关闭。异常路径如果漏掉关闭，长期服务会耗尽文件描述符。

## 同步 Session 写入

`packages/coding-agent/src/core/session-manager.ts` 使用：

```ts
appendFileSync(this.sessionFile, `${JSON.stringify(entry)}\n`);
```

它把每条 Session entry 序列化成一行 JSON 并追加。选择同步写入是为了在进程内保证追加顺序和简单的一致性，但这也意味着大文件写入会占用主线程。

创建 Session 目录时：

```ts
mkdirSync(sessionDir, { recursive: true });
```

读取大量 Session 时则使用 `openSync`、`readSync`、`StringDecoder` 和按行解析，避免一次性把整个文件读成巨大字符串。

## 文件不存在不是唯一的失败

可运行示例：

```js
import { readFile } from "node:fs/promises";

for (const path of ["/tmp/definitely-missing", "/tmp"]) {
  try {
    await readFile(path, "utf8");
  } catch (error) {
    console.log(path, error.code, error.message);
  }
}
```

第二个路径通常得到 `EISDIR`。错误处理必须覆盖这些真实情况，而不是只检查“是否存在”。

## 文件权限

```js
await writeFile("/tmp/private.txt", "secret", {
  encoding: "utf8",
  mode: 0o600,
});
```

权限会受到 umask、现有文件权限和平台影响。保存凭据时不能只依赖默认权限，应使用专门的安全存储和经过审查的路径。

## 写文件前先问四个问题

1. 这是覆盖、追加，还是先写临时文件再替换？
2. 写入中途失败时，读者会不会看到半截内容？
3. 多个并发写入者是否可能交错，需不需要队列或锁？
4. 文件有多大，是否应该用流而不是 `writeFile` 一次性写？

Pi 的 Session 采用“每条 entry 追加一行 JSON”的方式，适合顺序写入和逐行恢复。配置或快照需要整体替换时，则更适合临时文件加 rename。不同数据要有不同的写入策略，不能只因为 `writeFile` 方便就到处使用。

### 错误码与操作选择速查

| 场景 | 首选 API | 理由 |
|---|---|---|
| 读小配置 | `readFile` | 简单，错误处理集中 |
| 追加日志 / JSONL | `appendFile` | 只写末尾，天然适合事件流 |
| 覆盖但不让读者看到半截 | 临时文件 + `rename` | 同目录 `rename` 是原子的 |
| 超大文件 | `createReadStream` | 内存不随文件体积增长 |
| 需要确保“首次创建” | `open(..., "wx")` | 已有文件会报 `EEXIST`，避免覆盖 |

记住：覆盖、追加、原子替换是三种不同语义，别用一个 `writeFile` 打天下。

## 自测

1. 同步 `fs` API 在服务请求中使用有什么风险？
2. `ENOENT` 和 `EISDIR` 分别表示什么？
3. 为什么文件句柄要在 `finally` 中关闭？
4. `appendFile` 适合什么数据？并发追加要注意什么？
5. Pi 为什么采用 JSONL 追加，而不是每轮重写整个 Session？
6. 为什么“临时文件 + rename”能实现原子替换？
7. 为什么 `appendFile` 适合 JSONL，却不适合“更新一条已有记录”？


### 参考答案

::: details 第 1 题 · 同步 API 的阻塞代价
Node 在单线程里跑 JavaScript，同步 `fs` 调用会把事件循环整个卡住：这段时间内其他请求、流事件、定时器都无法推进，吞吐量塌陷。放进 Agent 循环里更明显，模型流式输出会被一起冻住。

同步 API 只适合进程入口的一次性初始化，比如 Pi 用 `mkdirSync(..., { recursive: true })` 确保 Session 目录存在。请求处理、工具执行这类路径应统一用 `node:fs/promises`。
:::

::: details 第 2 题 · ENOENT 与 EISDIR
`ENOENT` 表示路径不存在；`EISDIR` 表示把目录当成文件来读或写，例如对 `/tmp` 调用 `readFile()`。

两者说明“失败”不止一种形态，只检查“文件是否存在”会漏掉权限不足（`EACCES`）、路径中某一级不是目录（`ENOTDIR`）等情况。这些 `code` 是 `ErrnoException` 的属性，读取前要先判断异常是否为对象，不能假定所有异常都带 `code`。
:::

::: details 第 3 题 · 为什么在 finally 中关闭
打开的文件句柄对应操作系统的文件描述符，是有限的进程级资源。读取过程中抛错时，如果 `close()` 写在 `try` 里，异常路径就漏掉了关闭。

用 `try { ... } finally { await handle.close(); }` 可以保证两种路径都释放描述符。长期运行的服务漏掉几次不会立刻出事，但会持续泄漏，最终耗尽描述符，表现为所有文件操作一起失败。
:::

::: details 第 4 题 · appendFile 的适用场景
`appendFile` 在文件末尾写入、不截断已有内容，适合日志和追加式 Session 这类“只增不改”的数据：崩溃时已写入的部分仍然完整可读。

并发追加要小心：多个写入者同时追加时，一次写入不一定保持为连续一段，记录可能交错。Node 不提供跨进程锁，需要自己串行化——单写者、写入队列或显式锁，而不是并发 `appendFile` 后祈祷顺序正确。
:::

::: details 第 5 题 · 为什么用 JSONL 追加
Session 是只增的历史：每一轮产生的新 entry 一行 JSON，追加写入的成本只跟新增量有关，不会随文件变大而重复写旧数据。

如果每轮重写整个文件，复杂度是 O(n²) 的写放大，而且写一半崩溃就会丢掉全部历史。追加的代价是文件只增不减、坏行需要跳过，所以 `loadEntriesFromFile()` 才要 `openSync` + `readSync` 分块读取并逐行解析，而不是一次读成巨大字符串。
:::

::: details 第 6 题 · 读者只会看到完整版本

在同一个文件系统里，`rename` 是把目录项指向新文件，属于原子操作：读者要么看到旧文件，要么看到新文件，不会读到写了一半的内容。

要点：临时文件必须写在**目标所在目录**（否则可能跨文件系统，rename 不再原子）；写入失败要清理临时文件；写入后应先 `fsync` 再替换，才能兼顾断电安全。

:::

::: details 第 7 题 · 追加是语义，不是技巧

`appendFile` 只在文件末尾增加字节，成本固定、不会重写旧内容，而且多个写入者顺序追加时不会互相覆盖。这与 JSONL 的“事件日志”模型天然契合。

但“更新第 N 条记录”没有原地修改的概念：必须读出来、改好、再整体重写（或用追加一条新版本事件表示更新）。需要随机修改的场景应换用数据库，而不是 JSONL。

:::
## 练习

1. 读取一个不存在的文件和一个目录，分别记录 `error.code`。
2. 用 `appendFile` 连续写三行 JSONL，再用 `readFile` 读回并逐行解析。
3. 实现 `writeAtomic`，在 rename 前故意抛错，检查是否会留下临时文件。
4. 同时启动两个写入任务，观察追加顺序是否稳定，并解释为什么需要同步或队列。
5. 在 Pi 的 `session-manager.ts` 中找到所有同步文件操作，说明作者为什么接受阻塞。

## 在 Pi 中继续观察

阅读 `packages/coding-agent/src/core/session-manager.ts`：

- `getDefaultSessionDir()`
- `loadEntriesFromFile()`
- `SessionManager._persistEntry()`
- Session 文件损坏时的恢复或跳过逻辑

下一章：[第 23 章 path、URL 与文件定位](23-node-path-url.md)。
