# 第 22 章 文件系统 fs

## 本章目标

掌握 Node 的文件读取、写入、追加、目录创建、错误码和资源关闭。了解同步与异步 API 的取舍，并能读懂 Pi 的 Session 文件持久化。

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

## 自测

1. 同步 `fs` API 在服务请求中使用有什么风险？
2. `ENOENT` 和 `EISDIR` 分别表示什么？
3. 为什么文件句柄要在 `finally` 中关闭？
4. `appendFile` 适合什么数据？并发追加要注意什么？
5. Pi 为什么采用 JSONL 追加，而不是每轮重写整个 Session？

## 在 Pi 中继续观察

阅读 `packages/coding-agent/src/core/session-manager.ts`：

- `getDefaultSessionDir()`
- `loadEntriesFromFile()`
- `SessionManager._persistEntry()`
- Session 文件损坏时的恢复或跳过逻辑

下一章：[第 23 章 path、URL 与文件定位](23-node-path-url.md)。
