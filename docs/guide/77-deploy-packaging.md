---
title: "第 77 章 部署、打包与运维"
description: "在开发机上“能跑”与在服务器上“能稳定运行”是两件事。本章建立 Node.js 服务从源码到发布、启动、接收流量、关闭和排查问题的完整模型区分构建、打包、发布、部署和运行；读懂 `package.json` 的 `bin`、`main`、…"
---

# 第 77 章 部署、打包与运维

## 本章目标

在开发机上“能跑”与在服务器上“能稳定运行”是两件事。本章建立 Node.js 服务从源码到发布、启动、接收流量、关闭和排查问题的完整模型。

读完后你应当能：

- 区分构建、打包、发布、部署和运行。
- 读懂 `package.json` 的 `bin`、`main`、`types`、`exports` 和 `files`。
- 解释 Pi 仓库为什么需要固定构建顺序。
- 设计健康检查、日志、优雅退出和环境变量加载。
- 避免把密钥、Session 文件和用户数据放进不可信目录。
- 理解反向代理、HTTPS 和转发头的信任边界。
- 做一次最小但完整的部署前检查。

## 前置知识

建议先读第 20、21、22、27、28、30、31、33、34、70、71 章。你需要知道进程、环境变量、文件系统、HTTP、信号、npm 和 TypeScript 构建。

### 从源码到用户手上有五站

| 阶段 | 产物 | 失败时通常意味着 |
|---|---|---|
| 构建 build | `dist/` | 源码或类型问题 |
| 打包 pack | npm 包 / 容器镜像 | 文件清单或依赖问题 |
| 发布 publish | registry / artifact | 权限或版本问题 |
| 部署 deploy | 目标环境上的文件 | 环境差异 |
| 运行 run | 进程与健康检查 | 配置或运行时依赖 |

`package.json` 的 `bin` 决定命令入口、`main`/`exports` 决定模块入口、`types` 指向声明文件、`files` 决定包里真正带什么。构建和类型检查也不是一回事：转译成功不代表类型正确。

## 五个阶段不要混用

```mermaid
flowchart LR
    Source["源码"] --> Build["构建<br/>生成 dist"]
    Build --> Pack["打包<br/>npm pack / 容器镜像"]
    Pack --> Publish["发布<br/>registry / artifact"]
    Publish --> Deploy["部署<br/>安装到目标环境"]
    Deploy --> Run["运行<br/>启动、健康检查、接流量"]
```

- 构建失败：源码或类型有问题。
- 打包失败：入口、资源或 `files` 配置有问题。
- 发布失败：registry、权限或版本有问题。
- 部署失败：目标环境、依赖或配置有问题。
- 运行失败：进程、网络、权限、数据或外部服务有问题。

先定位阶段，再改东西。把“线上启动失败”误判成“源码编译失败”，会浪费很多时间。

## 运行环境

Pi 的根 `package.json` 声明：

```json
{
  "type": "module",
  "engines": {
    "node": ">=22.19.0"
  }
}
```

这有两个直接后果：

1. `.js` 文件默认按 ESM 解释，使用 `import` 而不是 `require`。
2. 目标机器必须满足最低 Node 版本。

部署前检查：

```bash
node --version
node -p "process.platform + ' ' + process.arch"
```

开发机是 Node 26，不表示生产机也有 Node 26。最低版本不保证所有可选功能都可用；镜像、CI 和本地开发最好固定同一个主版本。

## 包入口

`packages/coding-agent/package.json` 的关键字段：

```json
{
  "bin": {
    "pi": "dist/bundle/cli.js"
  },
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    },
    "./rpc-entry": {
      "import": "./dist/bundle/rpc-entry.js"
    }
  },
  "files": [
    "dist",
    "docs",
    "examples",
    "schemas",
    "containerization.md",
    "CHANGELOG.md"
  ]
}
```

### `bin`

`bin.pi` 让 npm 在安装后生成 `pi` 命令。用户运行的是：

```text
node_modules/.bin/pi
```

它最终指向 `dist/bundle/cli.js`。如果只构建普通 `dist/cli.js` 而没有生成 bundle，命令行入口可能不存在。

### `main` 与 `exports`

`main` 是旧工具使用的默认入口。现代 ESM/Node 主要看 `exports`：

- `@earendil-works/pi-coding-agent` 解析到 `dist/index.js`。
- `@earendil-works/pi-coding-agent/rpc-entry` 解析到 RPC bundle。

没有写在 `exports` 中的内部文件不应被外部依赖导入。包内路径不是公共 API。

### `types`

TypeScript 用户通过 `types` 找到 `.d.ts`。发布包时只带源码而不带声明文件，会让调用方失去类型信息。

### `files`

`files` 是发布白名单。它决定 `npm pack` 包含什么。一个文件在本地存在，不代表会进入 tarball。

发布前检查：

```bash
cd packages/coding-agent
npm pack --dry-run
```

检查列表里是否有：

- CLI bundle。
- 库入口和类型声明。
- 运行所需的资源文件。
- `package.json`、README、许可证或第三方声明。

检查是否误带了：

- `.env`。
- Session 数据。
- 测试缓存。
- 本地模型凭据。
- 不该发布的数据库文件。

## 构建顺序

Pi 是 npm workspaces monorepo。包之间有依赖，构建顺序固定：

```mermaid
flowchart LR
    T["telemetry"] --> S["schema"]
    S --> C["chord"]
    C --> TUI["tui"]
    TUI --> CM["codemode"]
    CM --> MCP["mcp"]
    MCP --> AI["ai"]
    AI --> D["durable"]
    D --> E["env"]
    E --> A["agent"]
    A --> CA["coding-agent"]
```

根命令：

```bash
npm run build
```

实际执行顺序是：

```mermaid
flowchart LR
    Telemetry["telemetry"] --> Schema["schema"] --> Chord["chord"] --> TUI["tui"]
    TUI --> Codemode["codemode"] --> MCP["mcp"] --> AI["ai"]
    AI --> Durable["durable"] --> Env["env"] --> Agent["agent"] --> CodingAgent["coding-agent"]
```

为什么不能随便并行？假设 `coding-agent` 在 `agent` 的 `dist/` 出现之前就开始打包。TypeScript 或 esbuild 可能读到旧产物，甚至直接找不到模块。

### 构建与类型检查不是一回事

常见命令分工：

| 命令 | 作用 |
|---|---|
| `npm run build` | 生成 `dist/`、bundle 和运行资源 |
| `npm run check` | lint、依赖检查、类型检查等 |
| `./test.sh` | 仓库约定的非 e2e 测试入口 |

构建成功不证明类型检查通过；类型检查通过也不证明 bundle 包含运行资源。部署前应使用项目规定的检查，而不是只跑一个命令。

本章是文档改动，不需要为了阅读执行这些命令。真正发布代码时，按仓库 `AGENTS.md` 和 CI 要求执行。

## 产物结构

一个典型 Node 包的发布产物：

```text
package/
├── package.json
├── README.md
├── dist/
│   ├── index.js
│   ├── index.d.ts
│   ├── bundle/
│   │   ├── cli.js
│   │   └── rpc-entry.js
│   └── ...
└── schemas/
```

不要把“源码目录结构”直接当成“发布结构”。`dist/` 可能：

- 合并多个模块。
- 复制 JSON、模板、图片等资源。
- 生成平台相关二进制。
- 在 bundle 内嵌依赖。

部署脚本应引用构建后的入口，而不是 `src/main.ts`。

## 三种分发方式

### npm 包

适合 CLI、库和 JS 运行时：

```bash
npm install -g @earendil-works/pi-coding-agent
pi --help
```

优点：

- 版本和依赖由 npm 管理。
- 跨平台。
- 易于升级。

风险：

- 需要 Node 运行时。
- 安装脚本和传递依赖是供应链边界。
- 用户机器的全局目录权限可能带来问题。

### 容器镜像

适合服务端部署：

```mermaid
flowchart LR
    Build["构建机<br/>npm ci + build"] --> Image["镜像<br/>应用 + Node 运行时"]
    Image --> Registry["镜像仓库"]
    Registry --> Host["生产主机"]
    Host --> Process["非 root 进程"]
```

优点：

- 运行时和系统库可固定。
- 回滚可基于镜像 digest。
- 易于设置只读文件系统、资源限制和网络策略。

风险：

- 镜像可能很大。
- 容器不是自动安全沙箱，挂载和权限仍需设计。
- 把密钥写进镜像层会永久留在历史中。

### 单文件二进制

Pi 的 `coding-agent` 有 `build:binary` 脚本，使用 Bun 编译。它能减少目标机器安装 Node 的步骤，但产物与平台、CPU 架构和资源打包方式相关。

不要因为“二进制”就认为它自动安全或自动跨平台。仍需验证：

- 目标操作系统和架构。
- 运行时资源是否被嵌入。
- 动态库和原生模块。
- 子进程、Worker 和临时目录权限。
- 升级与签名。

## 部署拓扑

一个保守的 Node 服务部署：

```mermaid
flowchart TB
    User["浏览器 / 客户端"] -->|HTTPS| Proxy["反向代理<br/>TLS、超时、请求体上限"]
    Proxy -->|HTTP 127.0.0.1| App["Node 进程<br/>非 root"]
    App --> DB["SQLite / 数据库"]
    App --> FS["受控数据目录"]
    App --> Ext["外部 API / LLM Provider"]
    App --> Log["结构化日志"]
    Health["监控"] -->|"GET /health"| Proxy
```

关键原则：

- TLS 在可信入口终止。
- 应用只监听 loopback 或私有网络时，通常由同机代理转发。
- 数据目录单独挂载，有明确读写权限。
- 日志不依赖交互式终端。
- 健康检查不泄露版本、密钥和内部路径。

## 配置与环境变量

配置优先级要固定，例如：

```mermaid
flowchart TD
    CLI["命令行参数"] -->|最高优先级| Env["环境变量"]
    Env --> File["配置文件"]
    File --> Default["默认值"]
```

代码中集中读取并校验：

```js
function readPort(env) {
  const raw = env.PORT ?? "3000";
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT must be an integer from 1 to 65535, got ${raw}`);
  }
  return port;
}

const config = {
  port: readPort(process.env),
  dataDir: process.env.DATA_DIR ?? "./data",
  logLevel: process.env.LOG_LEVEL ?? "info",
};
```

启动时失败，比运行到第一个请求时才失败更好。

### 密钥不要进入源码和镜像

不要把下面内容提交：

- API key。
- OAuth token。
- Session cookie secret。
- 数据库密码。
- SSH 私钥。

不要把密钥写进：

- Dockerfile 的 `ARG` 或 `ENV`。
- Git 仓库中的 `.env`。
- 前端 bundle。
- 异常消息。
- 带完整请求体的日志。

`.env` 只是本地开发便利，不是生产密钥管理系统。生产环境应使用平台的 secret 注入、权限受限的环境变量或专用密钥服务。

### 环境变量也不是绝对安全

同用户进程、崩溃转储、进程监控和错误上报工具可能读取环境变量。高价值密钥仍需要更严格的隔离和轮换。

## 启动自检

进程开始接流量前至少检查：

1. Node 版本是否满足要求。
2. 必需配置是否存在且格式正确。
3. 数据目录是否存在、可读写。
4. 数据库迁移是否完成。
5. 端口能否绑定。
6. 必要的外部服务是否可达。
7. 临时目录和 Worker 脚本是否可访问。

不要在校验失败后继续启动一个“半可用”服务。让它以非零状态退出，让编排系统报告失败。

## 健康检查

健康检查至少分两种：

### liveness

回答“进程是否还活着”。它应快速、低成本、不依赖外部服务。

```http
GET /health/live
200 {"ok":true}
```

如果 liveness 依赖数据库，数据库短暂变慢会导致编排系统反复重启本来健康的进程。

### readiness

回答“现在能否接收业务流量”。它可以检查：

- 必需配置。
- 数据库连接。
- 迁移状态。
- 必要的外部依赖。

```http
GET /health/ready
200 {"ok":true}
503 {"ok":false,"reason":"database"}
```

不要把完整内部错误、凭据或堆栈直接返回给未认证调用方。详细原因写日志，响应只给稳定错误码。

## 日志

容器和服务器没有“控制台窗口”。日志要写成可被收集的流：

- 应用运行日志写 stdout 或通过 logger 输出。
- 诊断和启动错误写 stderr。
- RPC/JSONL 模式下，stdout 可能是严格协议通道，不能混日志。

推荐结构化日志：

```json
{
  "time": "2026-01-01T00:00:00.000Z",
  "level": "info",
  "event": "server_started",
  "port": 3000,
  "version": "1.9.1"
}
```

需要避免：

- 每个请求打印完整 body。
- 打印 `Authorization`、cookie、token。
- 将用户文本无条件写入长期日志。
- 用字符串拼接制造难以查询的日志格式。

日志中要有请求 ID，但不要把请求 ID 当作认证凭据。

## 优雅退出

进程收到 `SIGTERM` 时，不应立刻 `process.exit(0)`。它应当：

1. 停止接收新连接。
2. 标记 readiness 为失败。
3. 等待正在处理的请求完成。
4. 取消或终止超时的 Worker。
5. 关闭数据库、文件句柄、MCP 子进程和网络连接。
6. 在截止时间后强制退出。

```mermaid
sequenceDiagram
    participant O as 编排系统
    participant P as Node 进程
    participant S as HTTP Server
    participant W as 正在运行的任务
    O->>P: SIGTERM
    P->>P: shuttingDown = true
    P->>S: server.close()
    P->>P: readiness 返回 503
    S-->>P: 新连接停止
    P->>W: 等待已有任务或开始取消
    W-->>P: 完成 / 超时
    P->>P: 关闭 DB、子进程、句柄
    P-->>O: exit 0
```

示意代码：

```js
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) {
    process.exit(1);
    return;
  }
  shuttingDown = true;
  console.error(`received ${signal}, shutting down`);

  const force = setTimeout(() => {
    console.error("graceful shutdown timed out");
    process.exit(1);
  }, 15_000);
  force.unref();

  await closeHttpServer(server);
  await closeDatabase();
  await closeWorkers();
  clearTimeout(force);
  process.exitCode = 0;
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
```

`force.unref()` 让这个定时器本身不会阻止进程退出。超时仍要有一个外部强制终止兜底。

### Docker 的停止信号

容器主进程应直接运行 Node，或运行一个正确转发信号的轻量 init。Dockerfile 的 `CMD` 有两种常见写法，它们的进程结构不同。

shell form：

```dockerfile
CMD node dist/server.js
```

这种写法通常经过 `/bin/sh -c`，实际进程树中可能多一层 shell。信号是否转发取决于 shell 和运行方式。

exec form：

```dockerfile
CMD ["node", "dist/server.js"]
```

这种写法让 Node 更直接地成为主进程，信号处理通常更可预测，因此应优先使用。真正的信号行为仍要用 `docker stop`、容器日志和退出码验证，不能只看 Dockerfile 推断。若入口脚本还启动子进程，要确保它正确转发 `SIGTERM`。

## 反向代理与 HTTPS

代理应负责：

- TLS 证书。
- HTTP/2 或 HTTP/1.1 终止。
- 请求体上限。
- 连接超时。
- 慢客户端保护。
- 访问日志。
- 对 SSE/WebSocket 关闭缓冲并延长读超时。

### 不要盲信转发头

`X-Forwarded-For`、`X-Forwarded-Proto`、`Forwarded` 和类似头可以被客户端伪造。只有当你确认请求来自自己的可信代理，并且代理会覆盖这些头时，应用才可以读取它们。

安全顺序通常是：

```mermaid
flowchart LR
    Client["客户端"] --> Proxy["可信代理<br/>删除旧转发头并写入真实值"]
    Proxy --> App["应用"]
```

如果应用直接暴露公网，却根据 `X-Forwarded-For` 判断“本地请求”，攻击者可以伪造来源。

### SSE 与代理缓冲

SSE 要求事件尽快到达客户端。代理若缓冲响应，浏览器可能直到连接结束才收到全部事件。

需要检查：

- 关闭响应缓冲。
- 不要压缩每条极小的 SSE 事件。
- 保持长连接的空闲超时。
- 正确处理客户端断开。
- 发送 heartbeat，避免中间设备提前关闭空闲连接。

第 72 章有 SSE 和 WebSocket 的协议细节。

## 文件系统与进程权限

生产进程不应以 root 运行。需要区分：

- 应用代码：只读。
- 数据目录：读写。
- 临时目录：可写、受限、可清理。
- 日志目录：追加写。
- 密钥目录：最小权限，通常只允许运行用户读取。

```mermaid
flowchart LR
    Code["/app<br/>只读"] --> Process["Node 进程<br/>非 root"]
    Data["/data<br/>读写"] --> Process
    Temp["/tmp/app<br/>可写、限额"] --> Process
    Secret["secret mount<br/>只读、0600"] --> Process
    Process --> Log["stdout / 日志收集"]
```

不要把 Session、数据库和用户上传文件放进源码目录。下一次发布可能覆盖它们，回滚也可能把新旧数据混在一起。

## 持久化与升级

如果服务保存 Session：

- 明确数据目录。
- 备份数据库或 JSONL 文件。
- 升级前检查格式版本。
- 迁移要么向前兼容，要么有回滚计划。
- 不允许多个竞争进程同时写同一份状态，除非存储支持并发控制。

Pi 的 Session 是追加式 JSONL。Agent 应用若自己再写一份“当前状态”，要考虑两份数据谁是真值、崩溃时如何恢复。

SQLite 部署还要注意：

- 文件所在磁盘是否支持锁。
- 是否有多个进程写同一个库。
- 是否启用合适的 journal/WAL 模式。
- 备份是否在一致状态下进行。

## 发布前检查

### 构建与包内容

```bash
npm run build
cd packages/coding-agent
npm pack --dry-run
```

确认：

- CLI 入口存在。
- 库入口和类型存在。
- 运行资源存在。
- 没有 `.env`、数据库、凭据和测试缓存。

### 启动冒烟测试

```bash
node dist/bundle/cli.js --help
```

服务端则至少测试：

```bash
PORT=3000 DATA_DIR=./tmp-data node dist/server.js
curl -i http://127.0.0.1:3000/health/live
```

冒烟测试只证明“入口能启动、健康接口能响应”。还要测试：

- 创建和读取一条真实业务数据。
- 客户端断开时资源能释放。
- 发送 `SIGTERM` 后能在截止时间内退出。
- 数据库不可用时 readiness 正确失败。

### 版本与回滚

发布物要有稳定标识：

- npm 版本。
- 容器 digest。
- Git commit。
- 构建时间。

能回滚的不只是二进制，还包括：

- 配置。
- 数据库 schema。
- Session 格式。
- 外部依赖版本。

只回滚代码、不回滚数据格式，可能让旧版本读不了新数据。

## p2 与 p4 的定位

`apps/p2` 明确标注为 prototype，可能被替换。它可以作为实验性 Web UI 学习，但不应被当作长期稳定的部署核心。

`apps/p4` 是“one Pi per person”的服务器架构，每个 session 一个 worker，建立在 Chord 和 Durable 上。它适合学习多进程、对象运行时和持久化执行，但部署要求、数据模型和 API 都比单进程 Node 服务复杂。

先掌握本章的单进程部署，再读第 64、65 章。不要把实验性应用的生产就绪程度写成比源码更确定的承诺。

## 安全清单

- Node 版本受支持。
- 依赖锁定并审查安装脚本。
- 不以 root 运行。
- 容器根文件系统尽量只读。
- 数据目录权限最小化。
- 密钥不在镜像、日志和仓库中。
- 代理覆盖转发头。
- 应用不直接信任公网 `X-Forwarded-*`。
- 请求体、并发数、工具输出和队列长度有上限。
- 超时、取消和优雅退出可用。
- 健康检查区分 liveness 与 readiness。
- 管理接口不暴露给公网。
- 备份和恢复演练过。

### 健康检查不是越多越好

liveness 回答“进程是否需要重启”，失败应重启容器；readiness 回答“现在能不能接流量”，失败只是从负载均衡摘除。把依赖故障写进 liveness，会造成级联重启。

反向代理负责 TLS、请求体上限、连接超时，并要对 SSE/WebSocket 关闭缓冲、延长读超时。不要盲信转发头，除非明确知道自己信任哪一层代理。

密钥不进源码和镜像；环境变量也不等于绝对安全——进程列表、崩溃转储、日志都可能泄露它。发布前做启动冒烟测试，保留版本与回滚路径。

## 常见错误

1. 只构建 `coding-agent`，却依赖尚未构建的 `agent` 或 `ai`。
2. 运行 `src/main.ts` 而不是发布产物。
3. 忘记把模板、图片或 schema 放进 `files`。
4. 把 `.env` 打进镜像。
5. 将 `SIGTERM` 直接变成 `process.exit()`，导致请求和文件写入被截断。
6. liveness 依赖外部 API，造成重启风暴。
7. 在 RPC 服务中向 stdout 打印日志。
8. 信任任何 `X-Forwarded-For`。
9. 代理缓存 SSE，导致流式输出看起来“卡住”。
10. 把 p2 当成稳定服务骨架。

## 自测与练习

1. 解释 `bin`、`exports` 和 `files` 各自影响什么。
2. 为什么 `npm run build` 的顺序不能随意打乱？
3. liveness 和 readiness 分别应该检查什么？为什么不能完全相同？
4. 画出一个 `SIGTERM` 后等待在途请求完成的时序图。
5. 一个 SSE 应用本地正常、线上只在一分钟后一次出现所有事件，最可能检查哪些代理设置？
6. 为一项服务写出部署检查表，至少覆盖密钥、权限、健康检查、日志和回滚。

7. 为什么 liveness 失败要重启，而 readiness 失败只是摘流量？
8. 为什么密钥既不能进镜像，也不能完全信任环境变量？

### 参考答案

::: details 第 1 题 · 三个包字段的职责
`bin` 决定安装后生成哪个命令：`"pi": "dist/bundle/cli.js"` 让 npm 创建 `node_modules/.bin/pi`。所以只构建了 `dist/cli.js` 而没有 bundle 时，命令入口可能根本不存在。

`exports` 决定包被 `import` 时哪些子路径可解析、用哪个文件，例如 `.` 解析到 `dist/index.js`、`./rpc-entry` 解析到 RPC bundle；未列出的内部路径不应被外部依赖导入。`files` 是 `npm pack` 的发布白名单，决定 tarball 里有什么。

三者互不替代：入口写对但 `files` 漏了 `dist`，安装后照样找不到文件；文件在本地存在，也不代表会进入发布包。
:::

::: details 第 2 题 · 构建顺序与产物依赖
仓库是 npm workspaces monorepo，下游包构建时要读取上游的 `dist/` 和 `.d.ts`。顺序固定为 telemetry → schema → chord → tui → codemode → mcp → ai → durable → env → agent → coding-agent。

如果 `coding-agent` 在 `agent` 的 `dist/` 出现之前打包，TypeScript 或 esbuild 可能读到旧产物，甚至直接报找不到模块。乱序的失败还会伪装成“源码有错”，所以要先定位是构建、打包还是运行阶段的问题，再改东西。
:::

::: details 第 3 题 · 存活与就绪检查的分工
liveness 只回答“进程是否还活着”：快速、低成本、不检查外部依赖。readiness 回答“现在能否接收业务流量”：可以检查必需配置、数据库连接、迁移状态和必要的外部服务，未就绪返回 503。

不能相同，因为 liveness 一旦依赖数据库，数据库短暂变慢就会让编排系统反复重启本来健康的进程，形成重启风暴；而 readiness 失败只需要暂时摘掉流量，不必杀掉进程。
:::

::: details 第 4 题 · SIGTERM 优雅退出时序
收到 `SIGTERM` → `shuttingDown = true` → `server.close()` 停止接收新连接 → readiness 返回 503 → 等待在途请求和任务完成（超时则取消）→ 关闭数据库、子进程和文件句柄 → `exit 0`。同时用 `force` 定时器兜底，`unref()` 后它不会自己阻止进程退出。

直接 `process.exit(0)` 会截断正在写的响应和文件。容器里用 exec form（`CMD ["node", "dist/server.js"]`）让 Node 成为主进程，信号处理才可预测。
:::

::: details 第 5 题 · SSE 代理缓冲排查
事件在约一分钟后一次性到达，说明被攒在代理里。依次检查：`proxy_buffering off`、响应头 `x-accel-buffering: no`、`cache-control: no-cache, no-transform`、是否启用了会攒块的 gzip 压缩、CDN 是否缓存了流、空闲超时是否断开了长连接（应配合 heartbeat）。还要确认应用调用了 `flushHeaders()`。

验证方法是 `curl -N` 直连应用看是否逐条到达，再经代理对比，即可定位是哪一层在缓冲。
:::

::: details 第 6 题 · 部署前检查清单
- 密钥：不入镜像层、仓库和日志，用平台 secret 注入；`.env` 只用于本地。
- 权限：非 root 运行，代码目录只读，数据目录最小读写，临时目录可写且限额。
- 健康检查：liveness 与 readiness 分开，readiness 覆盖数据库与迁移状态。
- 日志：结构化写 stdout，不打印请求体、token 和 cookie。
- 回滚：固定 npm 版本或镜像 digest，并能同时回滚配置、schema 和 Session 格式。
- 启动自检失败以非零状态退出，不带着半可用状态接流量。
:::


::: details 第 7 题 · 两种探针回答两个问题

liveness 失败说明进程自己已经不健康，重启才有可能恢复；readiness 失败多半是暂时依赖不可用或还在预热，重启解决不了，还会放大故障。

把数据库抖动写进 liveness，会让所有实例同时重启，把小问题变成大停机。

:::

::: details 第 8 题 · 泄露面不只一个

镜像层会被分发和缓存，密钥进去等于散播；环境变量会出现在进程环境、诊断接口和某些日志里。

应使用密钥管理服务和短期凭据，并限制谁能读取；日志脱敏是最后一道防线。

:::


## 下一章

下一部分进入实战：先不依赖真实模型，用可预测的 fake model 写出一个最小 Agent Loop。
