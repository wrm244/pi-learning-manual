---
title: "第 71 章 JSON API、认证与安全"
description: "HTTP API 一旦能被别人访问，就必须回答两个不同问题：你是谁：认证（authentication）；你能做什么：授权（authorization）。"
---

# 第 71 章 JSON API、认证与安全

## 本章目标

HTTP API 一旦能被别人访问，就必须回答两个不同问题：

- 你是谁：认证（authentication）。
- 你能做什么：授权（authorization）。

本章围绕这两个问题讲解 API key、cookie session、CSRF、密码哈希、输入校验、错误信息、限流和日志脱敏。最后用 Pi 的 p2 作为真实案例，但不会把 p2 的 prototype 设计当成稳定 API。

## 前置知识

先读第 27、34、70 章。需要理解 HTTP 状态码、信任边界和基本 JSON 处理。

## 信任边界图

```mermaid
flowchart TB
    Browser["浏览器"]
    Proxy["TLS 反向代理"]
    Server["Node API"]
    Session[("Session store")]
    DB[("业务数据")]
    Provider["模型 Provider"]

    Browser -->|"HTTPS + cookie"| Proxy
    Proxy -->|"可信代理连接"| Server
    Server --> Session
    Server --> DB
    Server -->|"API key 在服务端使用"| Provider
    Browser -.->|"永远不发送 Provider key"| Provider
```

最重要的边界不是“浏览器里有什么”，而是“服务端相信谁”。浏览器传来的任何字段都可能被修改，包括隐藏表单、URL 参数、请求头和本地存储。

## 认证与授权的区别

| 问题 | 名称 | 失败状态 |
|---|---|---|
| 请求者是谁 | 认证 | `401 Unauthorized` |
| 这个身份能否操作该资源 | 授权 | `403 Forbidden` |

例如用户已登录，但请求别人的会话：

- “没有登录”是认证失败，返回 `401`。
- “登录了，但这个会话不属于你”是授权失败，返回 `403`；对敏感资源也可以返回 `404`，避免泄露资源是否存在。

只在页面隐藏按钮不算授权。攻击者可以直接请求 API。

### 认证像门禁，授权像房间权限

| 问题 | 名称 | 典型状态 |
|---|---|---|
| 你是谁 | 认证 | 失败 `401` |
| 你能不能碰这个资源 | 授权 | 失败 `403` 或 `404` |

已登录但请求别人的会话，是授权失败，不是认证失败。对敏感资源返回 `404` 可以避免泄露“这个 ID 是否存在”。

只在页面上隐藏按钮不算授权：攻击者可以直接调用 API。每一次访问资源都要重新检查身份与归属。

## API key：适合机器对机器

API key 是一个高熵随机字符串。服务端不应保存明文 key，而应保存哈希和少量前缀，用于展示和查找。

```js
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

function createApiKey() {
  const secret = randomBytes(32).toString("base64url");
  return {
    plaintext: `pi_${secret}`,
    prefix: `pi_${secret.slice(0, 8)}`,
    digest: hashApiKey(`pi_${secret}`),
  };
}

function hashApiKey(value) {
  return createHash("sha256").update(value, "utf8").digest();
}

function apiKeyMatches(presented, expectedDigest) {
  const actual = hashApiKey(presented);
  return actual.length === expectedDigest.length &&
    timingSafeEqual(actual, expectedDigest);
}
```

数据库只存 `prefix` 和 `digest`。用户创建 key 时只展示一次明文。校验时先解析 `Authorization: Bearer ...`，再用常量时间比较摘要。

注意：

- API key 必须通过 HTTPS 传输。
- key 不应放在 URL 查询参数里，因为 URL 容易进入日志、浏览器历史和 Referer。
- 不要把 key 写进前端 bundle、移动端日志或错误响应。
- 给 key 绑定作用域、过期时间和可撤销状态。
- 为每个 key 记录最后使用时间，便于发现泄露。

### 为什么比较哈希

如果数据库泄露，明文 key 会立即被使用；哈希降低直接复用价值。API key 本身已经是高熵随机值，因此这里使用 SHA-256 足够，不需要像用户密码那样使用慢哈希。用户密码可能低熵，必须使用 `scrypt`、`argon2id` 或 `bcrypt`。

## Cookie Session：适合浏览器

浏览器不应把长期凭证放在 `localStorage`，因为任何 XSS 都能读取它。HttpOnly cookie 让 JavaScript 无法读取：

```http
Set-Cookie: __Host-pi_session=<opaque-id>; Path=/; Secure; HttpOnly; SameSite=Lax
```

字段含义：

- `HttpOnly`：页面脚本不能读取。
- `Secure`：只通过 HTTPS 发送。
- `SameSite=Lax`：跨站子请求通常不携带 cookie；顶级导航仍有例外。
- `Path=/`：该域下所有路径可见。
- `__Host-` 前缀要求 `Secure`、`Path=/` 且没有 `Domain`，可降低子域注入 cookie 的风险。

cookie 里放随机 session ID，服务端保存 session 状态。不要让 cookie 直接携带可伪造的 `{userId: 1}` 明文。

```mermaid
sequenceDiagram
    participant U as 用户
    participant B as 浏览器
    participant S as API
    participant Store as Session store

    U->>B: 提交登录凭据
    B->>S: POST /api/login + HTTPS
    S->>S: 校验密码哈希
    S->>Store: 创建高熵 session id
    Store-->>S: session 记录
    S-->>B: Set-Cookie HttpOnly Secure SameSite
    B->>S: 后续请求自动携带 cookie
    S->>Store: 查找并校验 session
    Store-->>S: userId, scopes, expiry
    S-->>B: 资源或 403
```

退出登录要在服务端撤销 session，而不只是删除浏览器 cookie。密码修改、发现泄露和“退出所有设备”都应使旧 session 失效。

## CSRF：浏览器自动带 cookie 的副作用

用户登录 `app.example` 后，访问恶意站点 `evil.example`。恶意站点可能让浏览器向 `app.example` 发请求，而浏览器会自动附带 cookie。若接口只凭 cookie 判断身份，就可能被借用身份。

防护层次：

1. `SameSite=Lax` 或 `Strict` 限制跨站携带。
2. 对状态变更请求检查 `Origin`，只接受明确允许的来源。
3. 使用 CSRF token，绑定 session，服务端比较。
4. 不把 `GET` 用作修改状态的接口。
5. 对高风险操作要求重新确认或二次认证。

一个简单的 Origin 检查：

```js
const allowedOrigins = new Set(["https://app.example"]);

function assertSameOrigin(request) {
  const origin = request.headers.origin;
  if (origin !== undefined) {
    if (!allowedOrigins.has(origin)) {
      const error = new Error("cross-origin request refused");
      error.status = 403;
      throw error;
    }
    return;
  }

  // 非浏览器客户端可能没有 Origin。若它使用 cookie，必须另有 CSRF token。
  // 不要把“没有 Origin”直接当成可信。
}
```

`SameSite` 不是万能药，旧浏览器、同级子域和某些导航行为仍需考虑。CORS 也不是认证：CORS 限制浏览器读取响应，不阻止请求到达服务器。

## 密码哈希

用户密码不能使用 SHA-256 直接哈希，因为攻击者可以高速猜测。应使用带盐、可调成本的算法：

```js
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);

async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

async function verifyPassword(password, encoded) {
  const [algorithm, saltText, hashText] = encoded.split("$");
  if (algorithm !== "scrypt") return false;

  const salt = Buffer.from(saltText, "base64url");
  const expected = Buffer.from(hashText, "base64url");
  const actual = await scrypt(password, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
```

这仍是教学实现。真实项目应使用经过审计的密码库，按机器能力选择参数，给 scrypt 设置合理的 CPU 和内存成本，并在登录失败时保持近似一致的响应时间。不要自己发明加密算法。

## 授权：每次访问资源都要检查

常见漏洞是对象级授权缺失，也叫 IDOR：

```js
// 错误：只要登录就能读取任意 run
app.get("/api/runs/:id", (request, response) => {
  response.json(runs.get(request.params.id));
});
```

正确做法是把“资源属于谁”纳入查询：

```js
function getRunForUser(runId, userId) {
  const run = runs.get(runId);
  if (!run || run.ownerId !== userId) return undefined;
  return run;
}
```

权限可能比“拥有者”更复杂：管理员、共享链接、团队成员、只读访客。把它们写成明确的策略，不要散落在每个 handler 的 `if` 里。

### 凭据在存储里不该是明文

API key 比较用哈希后的定长时间比较，避免按字节提前返回造成的计时侧信道；密码则用 bcrypt/argon2 这类慢哈希并加盐，不能用普通 SHA-256 糊弄。

浏览器场景还要防 CSRF：`SameSite`、检查 `Origin`、CSRF token、不用 GET 改状态，高风险操作要求二次确认。

限流保护登录和昂贵模型调用；日志脱敏确保 token、key、手机号不落盘。单进程内存令牌桶只适合学习，多实例要换成共享存储。

## 输入校验与错误信息

JSON 解析成功不等于字段正确。至少校验：

- 类型：字符串、数字、布尔值。
- 必填和可空。
- 长度、范围和枚举。
- 数组元素数量。
- 文件大小和 MIME 类型。
- 未知字段是否允许。

错误消息应帮助客户端修正，但不要泄露内部实现。登录失败统一返回“凭据无效”，不要告诉攻击者“这个邮箱存在但密码错误”，否则会产生用户枚举。

## 限流

限流保护登录、创建运行和昂贵模型调用。一个最小的内存令牌桶只适合单进程学习：

```js
const buckets = new Map();

function allow(key, capacity = 10, refillPerSecond = 1) {
  const now = performance.now() / 1000;
  const bucket = buckets.get(key) ?? { tokens: capacity, at: now };
  bucket.tokens = Math.min(capacity, bucket.tokens + (now - bucket.at) * refillPerSecond);
  bucket.at = now;

  if (bucket.tokens < 1) {
    buckets.set(key, bucket);
    return false;
  }

  bucket.tokens -= 1;
  buckets.set(key, bucket);
  return true;
}
```

生产环境要考虑多进程共享、代理后的真实客户端地址、分布式限流和内存清理。不要把用户可控的任意 header 直接当作限流键。限流返回 `429` 时可以带 `Retry-After`。

## 日志脱敏

日志要能排障，但不能保存秘密。至少过滤：

- `Authorization`、`Cookie`、`Set-Cookie`。
- API key、access token、refresh token、密码。
- 一次性登录 token。
- 包含密钥的 URL 查询参数。

结构化日志比拼接字符串更容易过滤：

```js
console.log(JSON.stringify({
  level: "info",
  event: "request_failed",
  requestId,
  status: 500,
  error: error.name,
}));
```

不要记录完整 prompt、Session 内容或文件内容，除非你明确接受隐私风险并有访问控制。

## p2 的真实设计

Pi 的实验性 Web UI p2 在 `apps/p2`，提供了几个值得学习的边界：

- 服务监听 loopback 不代表请求者就是 owner。
- owner 身份来自私有数据目录里的 owner key，文件权限是 `0600`。
- 浏览器首次登录使用启动时打印的一次性 token，token 十分钟有效且只能用一次。
- 成功后签发 `HttpOnly`、`SameSite=Lax` 的 cookie。
- 远程使用要求 HTTPS。
- 不应把 p2 当成稳定依赖；它的数据格式和 API 会变化。

```mermaid
flowchart TD
    Local["本地浏览器"] -->|"127.0.0.1 不是身份证明"| Server["p2 server"]
    Server -->|"读取 0700 数据目录中的 0600 owner-key"| Key["owner-key"]
    Token["一次性 token"] --> Login["/owner/claim"]
    Login --> Cookie["HttpOnly session cookie"]
    Cookie --> Server
    Server --> Runtime["Session worker / Durable"]
```

从 p2 可以学到的是认证边界和生命周期，而不是照抄它的具体路由。详细阅读见第 65 章。

## 常见误解

1. “请求来自 `127.0.0.1`，所以一定可信”。同机其他用户也能连接。
2. “用了 CORS 就安全”。CORS 保护的是浏览器读取，不是服务端认证。
3. “`HttpOnly` 能防所有 XSS 后果”。它能降低 cookie 被窃取的风险，但不能阻止 XSS 借用户身份发请求、读页面或操作 DOM。
4. “JWT 不需要服务端 session”。JWT 仍需验证签名、过期、受众和撤销策略。
5. “隐藏字段或前端校验已经足够”。攻击者可以绕过所有客户端代码。
6. “日志只在内部，记录密码没关系”。内部日志也会被备份、转发和搜索。

## 自测与练习

1. 为第 70 章的服务加一个 Bearer API key 中间件，要求所有 `/api/*` 请求通过。
2. 模拟用户 A 读取用户 B 的 run，返回 `403` 或安全的 `404`。
3. 给登录接口加简单的限流，验证超过限制返回 `429`。
4. 写出 `SameSite=Lax`、`Secure`、`HttpOnly` 各防住什么，以及不能防住什么。
5. 故意在日志里放入假 token，写一个脱敏函数把它替换成 `[REDACTED]`。
6. 解释为什么“密码哈希”和“API key 哈希”可以使用不同算法。

7. 为什么比较 API key 要用定长时间比较？
8. 为什么单进程内存限流不能直接搬到多实例部署？

### 参考答案

::: details 第 1 题 · Bearer 中间件
在路由分派前解析 `Authorization`，只对 `/api/*` 生效：

```js
function requireApiKey(request) {
  const header = request.headers.authorization ?? "";
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) throw Object.assign(new Error("missing api key"), { status: 401 });
  const presented = match[1];
  const record = keys.find((k) => k.prefix === presented.slice(0, 11));
  const actual = hashApiKey(presented);
  if (!record || !timingSafeEqual(actual, record.digest)) {
    throw Object.assign(new Error("invalid api key"), { status: 401 });
  }
}
```

数据库只存 `prefix` 与 `digest`，比较用 `timingSafeEqual`；失败返回 `401`，不要回显 key。验证：不带 header 与带错误 key 都得 401，正确 key 放行，且 key 不出现在 URL 或日志里。
:::

::: details 第 2 题 · 对象级授权
不能只检查“已登录”，要把资源归属放进查询本身：

```js
function getRunForUser(runId, userId) {
  const run = runs.get(runId);
  if (!run || run.ownerId !== userId) return undefined;
  return run;
}
```

handler 里 `const run = getRunForUser(match[1], session.userId)`；取不到就返回 `403`（明确知道资源存在）或 `404`（敏感资源，避免暴露存在性）。验证：用户 A 的 session 请求用户 B 的 run，必须拿不到内容。只在前端隐藏按钮不算授权，攻击者可以直接请求 API。
:::

::: details 第 3 题 · 登录限流
用 `allow(key)` 令牌桶包住登录 handler：key 应来自可信身份，例如“客户端 IP + 账号”，不要直接用任意 `x-forwarded-for`；容量和补充速率按登录成本设置，失败也计数。

```js
if (!allow(`login:${ip}:${body.email}`, 5, 0.1)) {
  return sendJson(response, 429, { error: "rate_limited" }, {
    "retry-after": "10",
  });
}
```

验证：连续请求超过容量后返回 `429` 和 `Retry-After`，等待补充后恢复。生产环境还要考虑多进程共享计数、代理后的真实地址和 Map 清理；内存桶只适合单进程学习。
:::

::: details 第 4 题 · 三个 cookie 属性的边界
- `HttpOnly`：JavaScript 读不到 cookie，降低 XSS 直接窃取 session 的风险；但不能阻止 XSS 借用户身份发请求、读页面或操作 DOM。
- `Secure`：只通过 HTTPS 发送，防止明文链路泄露；本地 HTTP 调试时不会发送。
- `SameSite=Lax`：跨站子请求通常不携带 cookie，顶级导航仍有例外，可缓解 CSRF；但旧浏览器、同级子域和某些导航行为仍需 CSRF token 与 `Origin` 检查。

`__Host-` 前缀还要求 `Secure`、`Path=/` 且无 `Domain`。CORS 不是认证，它只限制浏览器读取响应，不阻止请求到达服务器。
:::

::: details 第 5 题 · 日志脱敏函数
先对结构化对象做递归替换，再 `JSON.stringify`，避免拼接字符串时漏字段：

```js
const SECRET = /^(authorization|cookie|set-cookie|password|token|api[-_]?key)$/i;

function redact(value, key = "") {
  if (SECRET.test(key)) return "[REDACTED]";
  if (Array.isArray(value)) return value.map((v) => redact(v));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, redact(v, k)]),
    );
  }
  return value;
}
```

还要过滤 URL 查询参数里的密钥、`Bearer` 头、refresh token 和一次性登录 token。测试：放入假 token 后断言输出中不包含原值。
:::

::: details 第 6 题 · 两种哈希的选择
用户密码是低熵、可猜测的输入，攻击者拿到哈希后可以高速字典攻击，所以必须用带盐、可调成本的慢哈希，如 `scrypt`、`argon2id` 或 `bcrypt`，并保持登录失败响应时间近似一致。

API key 由服务端用 `randomBytes` 生成，已经是高熵随机值，暴力猜测不可行，用 SHA-256 足够，而且每次请求都要校验，慢哈希会拖垮吞吐。两者都只存哈希（API key 另存前缀用于查找与展示），比较都用 `timingSafeEqual`，泄露时都无法直接复用明文。
:::


::: details 第 7 题 · 提前返回会泄露前缀

普通字符串比较在第一个不同字节处返回，攻击者可以测量响应时间逐字节猜出正确 key。定长时间比较无论在哪一位失败都耗时相近。

存储端只保存 key 的哈希，比较时也用哈希值，可以进一步降低泄露面。

:::

::: details 第 8 题 · 每个实例各有一本账

内存令牌桶只统计自己进程里的请求。三个实例各放 10 次，实际总额度就是 30 次；重启后计数也清零。

多实例需要 Redis 等共享存储做集中计数，或把限流放在网关层。

:::


## 下一章

下一章把普通 JSON API 扩展成单向流和双向连接：SSE 与 WebSocket。
