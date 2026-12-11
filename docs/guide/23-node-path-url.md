# 第 23 章 path、URL 与文件定位

## 本章目标

区分文件系统路径和 URL，掌握 `path.join`、`path.resolve`、`fileURLToPath`、`pathToFileURL`、`URL` 和跨平台路径比较。Pi 需要在源码目录、npm 安装目录和二进制环境之间定位资源，这一章是读启动代码的前置知识。

## 前置知识

- 知道相对路径和绝对路径的区别。
- 会使用 `import.meta.url`。
- 理解 URL 的 path、query、hash 三段大致是什么。

## 关键术语

| 术语 | 含义 |
|---|---|
| 路径分隔符 | POSIX 的 `/` 与 Windows 的 `\` |
| 规范化 | 去掉 `.`、处理重复分隔符、整理 `..` |
| 绝对路径 | 从文件系统根开始的完整路径 |
| `file:` URL | 用 URL 语法表示本地文件位置的字符串 |
| URL 编码 | 把空格、中文等字符转换成百分号编码 |
| 符号链接 | 一个路径指向另一个路径的文件系统对象 |

## 文件路径不是 URL

```text
/Users/me/project/package.json
file:///Users/me/project/package.json
https://example.com/package.json
```

第一个是文件系统路径。第二个是 `file:` URL，第三个是网络 URL。它们不能直接用字符串拼接互换。

## `path.join`

```js
import { join } from "node:path";

const file = join("/Users/me", "project", "package.json");
console.log(file); // /Users/me/project/package.json
```

`join` 用当前平台的路径分隔符连接片段，并规范化多余分隔符。不要用字符串 `+ "/"` 手动拼接，Windows 路径会出现问题。

## `path.resolve`

```js
import { resolve } from "node:path";

console.log(resolve("src", "index.ts"));
console.log(resolve("/tmp", "..", "project"));
```

`resolve` 从右向左处理，直到得到绝对路径；没有绝对片段时以 `process.cwd()` 为基准。

比较：

```js
join("a", "b");            // a/b
resolve("a", "b");         // <cwd>/a/b
resolve("/tmp", "a", "b"); // /tmp/a/b
```

`join` 只组合，`resolve` 总会得到绝对路径。

## `dirname` 与 `basename`

```js
import { basename, dirname, extname } from "node:path";

const file = "/Users/me/project/src/index.ts";
console.log(dirname(file));  // /Users/me/project/src
console.log(basename(file)); // index.ts
console.log(extname(file));  // .ts
```

`basename(file, ".ts")` 可以去掉扩展名：

```js
console.log(basename(file, ".ts")); // index
```

## `relative`

```js
import { relative } from "node:path";

console.log(relative("/project/src", "/project/test/a.ts")); // ../test/a.ts
```

把一个绝对路径转换成相对路径适合展示结果。做安全判断时不要只比较 `relative` 字符串，应该规范化路径后再判断是否位于目标目录内。

## `fileURLToPath` 与 `pathToFileURL`

ESM 中 `import.meta.url` 是 `file:` URL：

```js
import { fileURLToPath, pathToFileURL } from "node:url";

console.log(import.meta.url);

const filePath = fileURLToPath(import.meta.url);
console.log(filePath);

const url = pathToFileURL(filePath);
console.log(url.href);
```

常见组合：

```js
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const assetPath = join(here, "assets", "help.txt");
```

URL 里会有百分号编码，例如空格变成 `%20`。直接正则替换 `file://` 很容易出错，应使用官方转换函数。

## `URL` 对象

```js
const url = new URL("https://example.com:8443/api/sessions?id=1#top");

console.log(url.protocol); // https:
console.log(url.hostname); // example.com
console.log(url.port);     // 8443
console.log(url.pathname); // /api/sessions
console.log(url.searchParams.get("id")); // 1
```

修改：

```js
url.searchParams.set("limit", "10");
console.log(url.toString());
```

处理 HTTP 查询参数时使用 `URL` / `URLSearchParams`，不要手写字符串切割。

## URL 与路径解码

```js
const url = new URL("http://localhost:3000/files/a%20b.txt");
console.log(url.pathname); // /files/a%20b.txt
console.log(decodeURIComponent(url.pathname)); // /files/a b.txt
```

路径参数解码后仍不能直接信任。`..`、编码后的分隔符和符号链接都可能绕过简单的路径拼接。执行文件访问前必须做规范化与边界检查。

## Pi 的资源定位

`packages/coding-agent/src/config.ts` 开头把模块 URL 转成路径：

```ts
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
```

但业务代码不应到处重复这段逻辑。仓库要求通过 `src/config.ts` 的 helper 访问包资源，因为代码可能处于：

- source checkout。
- npm 安装后的 `node_modules`。
- standalone binary。
- 不同平台的打包目录。

直接使用相对 `process.cwd()` 的路径，在用户从其他目录启动 `pi` 时会找不到资源。

## 路径比较

简单字符串比较：

```js
"/tmp/project" === "/tmp/project/"; // false
```

更好：

```js
import { resolve } from "node:path";

const a = resolve("/tmp/project");
const b = resolve("/tmp/project/");
console.log(a === b); // true
```

还需要考虑：

- 符号链接。
- Windows 大小写不敏感。
- 不同分隔符。
- 相对路径和绝对路径。

Pi 的 `packages/coding-agent/src/utils/paths.ts` 提供了 `resolvePath`、`normalizePath`、`pathsEqual` 等 helper。读路径相关代码时先看这些函数，不要自行做字符串比较。

## 符号链接

```js
import { realpath } from "node:fs/promises";

console.log(await realpath("/tmp/link"));
```

安全检查如果只验证符号链接的表象路径，可能被链接指向目录外部。确需限制访问范围时，要明确产品是否解析 symlink，以及错误信息是否泄露真实路径。

## 临时目录

```js
import { tmpdir } from "node:os";
import { join } from "node:path";

const path = join(tmpdir(), "pi-demo");
console.log(path);
```

不要硬编码 `/tmp`，不同操作系统和测试环境可能不同。

## 实验：路径与 URL 往返

```js
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";

const path = resolve("docs", "pi-learning-manual", "README.md");
const url = pathToFileURL(path);
console.log(path);
console.log(url.href);
console.log(fileURLToPath(url));
```

### 路径找不到时的排查顺序

初学者遇到 `Cannot find module` 或 `ENOENT`，常常先怀疑“文件真的不存在”。更有效的顺序是：

1. 打印 `process.cwd()`，确认相对路径从哪开始。
2. 打印 `path.resolve(...)` 后的绝对路径，确认没有拼错目录。
3. 打印 `import.meta.url` 与 `fileURLToPath(import.meta.url)`，确认模块位置。
4. 检查文件扩展名、大小写和是否存在空格。
5. 对存在的路径调用 `realpath`，看是否被符号链接带到别处。

不要先写一堆 `try/catch` 把错误吞掉。先让真实路径显示出来，通常一眼就能发现是 cwd、扩展名还是 URL 编码的问题。

## 自测

1. `join` 和 `resolve` 的区别是什么？
2. 为什么不能把 `import.meta.url` 直接当文件路径使用？
3. URL 编码如何影响文件路径？
4. 为什么路径安全判断不能只比较字符串？
5. Pi 为什么集中管理资源路径 helper？

## 练习

1. 比较 `join("/tmp", "a", "..", "b")` 与 `resolve("/tmp", "a", "..", "b")` 的结果。
2. 把含空格和中文的路径转成 `file:` URL，再转回路径。
3. 在项目内外各运行一次同一个脚本，观察 `cwd` 和 `import.meta.url` 的差异。
4. 创建一个符号链接，比较表象路径与 `realpath` 的结果。
5. 阅读 `packages/coding-agent/src/utils/paths.ts`，说出每个 helper 解决的路径问题。

下一章：[第 24 章 Buffer、编码与二进制](24-node-buffer.md)。
