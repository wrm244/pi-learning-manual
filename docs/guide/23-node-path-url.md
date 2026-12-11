---
title: "第 23 章 path、URL 与文件定位"
description: "区分文件系统路径和 URL，掌握 `path.join`、`path.resolve`、`fileURLToPath`、`pathToFileURL`、`URL` 和跨平台路径比较。Pi 需要在源码目录、…"
---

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

### 把路径和 URL 想成两种地址

文件路径（`/Users/river/a.txt`）和 `file://` URL 都是“地址”，但语法和规则不同：

| 操作 | 用什么 | 为什么 |
|---|---|---|
| 拼目录 | `path.join` | 只拼接并规范化，不重置基准 |
| 从根重算 | `path.resolve` | 遇到以 `/` 开头的参数会从根开始 |
| 取文件名 / 目录名 | `path.basename` / `path.dirname` | 不依赖字符串切分 |
| `import.meta.url` → 路径 | `fileURLToPath` | URL 有编码和协议头，不能直接 `fs.readFile` |
| 路径 → URL | `pathToFileURL` | 给浏览器或 ESM 导入用 |

特别记住：`join("/a", "/b")` 得到 `/a/b`（拼接），`resolve("/a", "/b")` 得到 `/b`（以第二段为准）。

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

### 编码与解码：谁负责做什么

| 函数 | 作用 | 常见误用 |
|---|---|---|
| `encodeURIComponent` | 编码查询参数、路径片段 | 用来编码整个 URL（会把 `:` `/` 也编码） |
| `decodeURIComponent` | 还原被编码的片段 | 对整个 URL 解码后误伤 `%2F` 等特殊字符 |
| `new URL(input, base)` | 解析相对 URL | 把 `request.url` 当完整 URL 直接 new |
| `fileURLToPath` | 处理 `%20`、盘符、协议头 | 用字符串 `replace("file://", "")` 凑合 |

处理用户给的路径时，先 `resolve` 得到绝对路径，再确认它仍在允许的目录内——这是路径穿越防护的基本功。

## 自测

1. `join` 和 `resolve` 的区别是什么？
2. 为什么不能把 `import.meta.url` 直接当文件路径使用？
3. URL 编码如何影响文件路径？
4. 为什么路径安全判断不能只比较字符串？
5. Pi 为什么集中管理资源路径 helper？
6. 为什么 `path.join("/a", "/b")` 不会得到 `/b`？
7. 为什么比较路径包含关系时要先 `realpath`？


### 参考答案

::: details 第 1 题 · join 与 resolve
`join` 只按当前平台的分隔符把片段连起来并规范化，结果可以是相对路径：`join("a", "b")` 得到 `a/b`。`resolve` 从右向左处理，直到拼出绝对路径；没有绝对片段时以 `process.cwd()` 为起点，所以 `resolve("a", "b")` 得到 `<cwd>/a/b`。

结论：只想组合路径用 `join`，需要一个绝对路径用 `resolve`。不要用 `join(process.cwd(), "x")` 手工模拟 `resolve`，那样会绕过分隔符和 `..` 的规范化。
:::

::: details 第 2 题 · import.meta.url 不是路径
`import.meta.url` 是 `file:` URL，不是文件系统路径：它带 `file://` 前缀，且含百分号编码（空格会变成 `%20`）。直接把它传给 `readFile` 会得到一个不存在的路径。

正确做法是用 `node:url` 的 `fileURLToPath(import.meta.url)` 转换，反方向用 `pathToFileURL`。不要用正则删掉 `file://`，编码和平台差异会让手动替换出错。
:::

::: details 第 3 题 · URL 编码对路径的影响
URL 的 `pathname` 保留百分号编码：`new URL("http://localhost:3000/files/a%20b.txt").pathname` 仍是 `/files/a%20b.txt`，要 `decodeURIComponent` 才得到真实的 `a b.txt`。

所以把 URL 当路径直接用会打不开文件，把带空格或中文的路径裸拼进 URL 又会得到非法 URL。解码之后仍不能直接信任，`..`、编码过的分隔符和符号链接都可能绕过简单拼接，访问前要规范化和边界检查。
:::

::: details 第 4 题 · 为什么不能只比较字符串
字符串比较经不起路径的等价形式：`"/tmp/project" === "/tmp/project/"` 是 `false`，而指向同一个目录。还有 `.`/`..`、重复分隔符、Windows 的大小写不敏感和不同分隔符。

更隐蔽的是符号链接：表象路径在允许的目录里，`realpath` 之后可能指向目录外部。因此安全判断要先 `resolve`/`normalize` 再比较（Pi 用 `packages/coding-agent/src/utils/paths.ts` 的 `resolvePath`、`normalizePath`、`pathsEqual`），必要时再解析 symlink。
:::

::: details 第 5 题 · 为什么集中管理资源路径
同一份代码可能运行在源码 checkout、npm 安装后的 `node_modules`、standalone binary 或不同平台的打包目录里，包资源相对谁并不是固定的。

`src/config.ts` 在模块开头把 `import.meta.url` 转成 `__filename` / `__dirname` 一次，业务代码通过它的 helper 取资源，就不会各处重复这段转换、也不会写出行为不一致的路径。如果改用相对 `process.cwd()` 的路径，用户从其他目录启动 `pi` 时就会找不到资源。
:::

::: details 第 6 题 · join 只拼接，resolve 才重置

`join` 把各段用分隔符连起来再规范化，它不会因为某一段以 `/` 开头就丢弃前面的部分，所以得到 `/a/b`。`resolve` 则从右往左处理，遇到绝对路径就把之前的结果全部丢掉，得到 `/b`。

想“在当前目录下找 b”，用 `join` 或直接拼相对段；想“以用户输入的绝对路径为准”，用 `resolve` 并检查是否越界。

:::

::: details 第 7 题 · 字符串路径不等于真实位置

符号链接会让两条字符串路径指向同一处，或让看起来在允许目录内的路径实际指到外面。比如 `data/link -> /etc`，字符串判断 `startsWith(dataDir)` 会放行，真实访问却跳出沙箱。

`realpath` 解析符号链接并返回真实绝对路径；先对允许目录和待检查路径都做 `realpath`，再判断包含关系，才能防住这类穿越。

:::
## 练习

1. 比较 `join("/tmp", "a", "..", "b")` 与 `resolve("/tmp", "a", "..", "b")` 的结果。
2. 把含空格和中文的路径转成 `file:` URL，再转回路径。
3. 在项目内外各运行一次同一个脚本，观察 `cwd` 和 `import.meta.url` 的差异。
4. 创建一个符号链接，比较表象路径与 `realpath` 的结果。
5. 阅读 `packages/coding-agent/src/utils/paths.ts`，说出每个 helper 解决的路径问题。

下一章：[第 24 章 Buffer、编码与二进制](24-node-buffer.md)。
