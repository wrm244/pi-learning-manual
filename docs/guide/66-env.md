---
title: "第 66 章 Env 远程执行环境"
description: "本章解释 `@earendil-works/pi-env` 如何让 Agent 在另一台机器上读写文件和运行命令。读完后你应当理解：为什么 Durable worker 本地运行，工具却可以在远端执行；…"
---

# 第 66 章 Env 远程执行环境

## 本章目标

本章解释 `@earendil-works/pi-env` 如何让 Agent 在另一台机器上读写文件和运行命令。读完后你应当理解：

- 为什么 Durable worker 本地运行，工具却可以在远端执行。
- `pi-env` daemon 如何部署、握手和通信。
- `ExecutionEnv`、`Connection` 和 terminal/process 的关系。
- 取消、断线、keepalive 和 kept terminal 分别意味着什么。
- SSH host key 与本地凭据的信任边界。

## 前置知识

先读第 20、22、25、26、27、28、34、62 章。重点理解进程、stdin/stdout、文件系统、SSH、AbortSignal 和 Durable。

## 问题：工具为什么要去远端

假设你在笔记本上运行 Pi，但代码在一个 GPU 服务器上。你希望：

- 模型请求和 Session 存储留在本地。
- `read`、`edit`、`bash` 在 GPU 服务器上执行。
- 工具看到的是远端路径和远端进程。
- 本地凭据不复制到远端。

最直接的做法是让 Agent 进程整个搬到远端，但这会带来新的密钥管理和部署问题。`pi-env` 选择另一条路：

```mermaid
flowchart TD
    Local["本地 Durable worker 和存储"] -->|SSH / 字节流| Daemon["远端 pi-env daemon"]
    Daemon --> Files["文件操作"]
    Daemon --> Commands["命令执行"]
    Daemon --> PTY["PTY"]
    Daemon --> Child["子进程"]
```

这样，本地仍然控制 Agent 状态，远端只提供“执行环境”。

## 两个核心对象

### `Connection`

`Connection` 管理一条到 daemon 的字节流。它可以：

- 通过 `command` 启动 `pi-env serve --token <hex>`。
- 通过 `transport` 接收任意双向字节通道。
- 处理 framing、取消、ping、断线和新 daemon 启动。
- 在关闭时结束自己启动的资源。

### `RemoteExecutionEnv`

`RemoteExecutionEnv` 实现 Durable 的 `ExecutionEnv`。它把上层文件与命令 API 转成 daemon 请求：

```ts
const env = new RemoteExecutionEnv({
  connection,
  id: "pi-env:gpu",
  cwd: "/home/me/project",
});
```

上层的工具代码不需要知道目标是本地还是远程。远端 daemon 的结果应与本机 `NodeExecutionEnv` 一致；差异主要可能在错误文案，而不是正常行为。

```mermaid
flowchart LR
    Tool["Agent tool"] --> API["ExecutionEnv API"]
    API --> Local["LocalExecutionEnv"]
    API --> Remote["RemoteExecutionEnv"]
    Local --> Node["本机 Node 文件与进程"]
    Remote --> Conn["Connection"]
    Conn --> SSH["SSH / 任意字节通道"]
    SSH --> Daemon["pi-env daemon"]
    Daemon --> RemoteFS["远端文件系统"]
    Daemon --> RemoteProc["远端进程与 PTY"]
```

## 架构

```mermaid
flowchart TB
    subgraph Local["本地机器"]
        Worker["Durable worker"]
        Store["Session / task storage"]
        Conn["Connection"]
        KnownHosts["私有 known_hosts"]
    end

    subgraph Transport["传输层"]
        SSH["SSH 连接<br/>BatchMode + 严格 host key"]
    end

    subgraph Remote["远端机器"]
        Daemon["pi-env daemon"]
        Tools["部署到 Tools 目录的二进制"]
        FS["文件系统"]
        Proc["命令 / PTY / process"]
    end

    Worker --> Store
    Worker --> Conn
    Conn --> KnownHosts
    Conn --> SSH
    SSH --> Daemon
    Daemon --> Tools
    Daemon --> FS
    Daemon --> Proc
```

本地 worker 和存储留在可信的一侧。远端 daemon 只获得执行操作所需的能力，不需要拿到本地模型 API key 或 Session 数据库。

## daemon 如何部署

包发布时会带上支持平台的 daemon。源码 checkout 默认没有已发布的 `bin/` 二进制，所以要先构建：

```bash
npm --prefix packages/env run build:daemon
```

连接 SSH 后，客户端会：

1. 检测远端 OS 和架构。
2. 查找是否已有对应 daemon。
3. 计算 SHA-256 并按哈希命名。
4. 缺失或不匹配时上传新二进制。
5. 每次启动前再次验证哈希。
6. 启动 `serve --token`。

daemon 放在平台规定的 Tools 目录：

| 平台 | 位置 |
|---|---|
| macOS | `~/Library/Application Support/Pi/Tools` |
| Linux / Android | `~/.local/share/pi/tools` |
| Windows | `%LOCALAPPDATA%\Pi\Tools` |

远端错误文案可能不同，但文件语义、命令退出码和取消行为应尽量与本地一致。

### Env 把工具搬到远端机房

| 对象 | 类比 | 职责 |
|---|---|---|
| daemon | 远端机房管理员 | 在目标机器上启动并管理执行环境 |
| `Connection` | 对讲机线路 | 负责建连、握手、帧收发 |
| `RemoteExecutionEnv` | 远端工具箱 | 提供文件读写、命令执行等能力 |

握手时先输出 `PI-ENV <token>` 同步行，让双方确认协议版本与凭据，再开始正式帧。懒连接意味着只有真正需要执行工具时才建立连接，减少空转成本。

## 握手与帧协议

SSH shell 启动时，用户的 shell 配置文件可能先打印内容。因此客户端不能把 stdout 的第一字节直接当协议数据。daemon 先写一行同步标记：

```text
PI-ENV <token>\n
```

客户端丢弃这一行之前的所有输出，之后才按 frame 解析。

```mermaid
sequenceDiagram
    participant C as Client / Connection
    participant S as SSH shell
    participant D as pi-env daemon

    C->>S: ssh ... pi-env serve --token T
    S-->>C: 可能的 shell 启动文本
    S->>D: 启动 daemon
    D-->>C: PI-ENV T
    Note over C: 丢弃标记前的文本
    C->>D: hello { protocol: 1 }
    D-->>C: os / arch / home / cwd / features
    C->>D: request(op=read ...)
    D-->>C: result 或 error
    C->>D: ping
    D-->>C: ping
```

每个 frame 包含：

- 32 位大端长度。
- 1 字节类型。
- 32 位请求 ID。
- 32 位 JSON 长度。
- JSON 对象。
- 原始 payload 字节。

单帧上限是 16 MiB，更大传输由客户端拆分。

帧类型：

| 类型 | 方向 | 含义 |
|---|---|---|
| request | client → daemon | 发起操作 |
| result | daemon → client | 成功完成 |
| error | daemon → client | 失败完成 |
| event | daemon → client | 进度、输出、watch 变化 |
| cancel | client → daemon | 取消指定请求 |
| ping | 双向 | 存活检测 |

错误对象包含 `code`、`message`，有时还有 `syscall`、`path`。可靠的程序应依赖 Node 风格错误码，例如 `ENOENT`、`EISDIR`，而不是依赖人类可读消息。

## 首次连接与 host key

SSH 不能“第一次就无条件相信远端”。客户端要求应用提供自己的 known-hosts 文件和固定 alias：

```ts
const target = {
  host: "gpu-box",
  knownHostsFile: "/data/ssh/known_hosts",
  hostKeyAlias: "pi-env-gpu",
};

const { lines, fingerprints } = await scanHostKey(target);
// 让 owner 通过可信渠道核对 fingerprint
await acceptHostKey(target, lines);
```

连接时使用：

- `BatchMode`，避免交互式密码提示。
- strict host-key checking。
- 固定 alias。
- 禁止 forwarding。
- 禁止共享连接。
- 不执行用户配置里的任意 `LocalCommand`。
- 不转发本地 locale。

```mermaid
flowchart TD
    A["首次连接"] --> B["扫描远端 host key"]
    B --> C["向 owner 展示 fingerprint"]
    C --> D{"owner 独立核对?"}
    D -->|否| E["拒绝连接"]
    D -->|是| F["写入应用私有 known_hosts"]
    F --> G["后续连接严格校验"]
    G -->|key 改变| H["停止并报警"]
```

“先接受再连接”不是多余步骤。它把信任决策放在一个明确的人类检查点。

## 懒连接

`sshConnection(target)` 返回一个 lazy connection。第一次操作前不会检测、上传或启动 daemon。好处是：

- 应用启动不因一台离线机器而阻塞。
- 网络错误在第一次真实操作时返回。
- 之后的操作可以再次尝试。

但要注意语义：一次失败不会永久禁用 connection，也不会把半完成的远端状态当成成功。

## 文件操作

`ExecutionEnv` 提供的不只是“读整个文件”。协议包含：

- `lstat`
- `realpath`
- `write` / `writeChunk`
- `truncate`
- `fsync` / `fsyncdir`
- `rename`
- `mkdir`
- `rm`
- `mkdtemp`
- `open` / `pread` / `fstat`
- `scanLines`
- `opendir` / `readdir`
- `close`

这解释了为什么远端行为能与本地接近：它不是用一堆 shell 命令拼接文件操作，而是有明确的文件原语。

`listFiles()` 是额外能力：

```ts
const listing = await env.listFiles(
  ".",
  { exclude: ["node_modules"] },
  context,
);
```

结果包含：

- 文件、目录、符号链接。
- 不跟随符号链接。
- 可跳过 `.git`、隐藏文件和 gitignore 内容。
- 受 `maxEntries`、`maxBytes`、`timeoutMs` 限制。
- 可返回 `truncated: true`。

这适合给 `@` 文件补全和代码搜索建立索引。

## 命令执行与取消

`exec` 可以接收 shell 字符串或 argv 数组。它返回退出码，并可选返回溢写到文件的输出路径。

```mermaid
sequenceDiagram
    participant Worker
    participant Env as RemoteExecutionEnv
    participant Daemon
    participant Shell

    Worker->>Env: exec(command, signal)
    Env->>Daemon: request exec
    Daemon->>Shell: 创建进程组
    Shell-->>Daemon: stdout / stderr event
    Daemon-->>Env: output frames
    Worker->>Env: abort()
    Env->>Daemon: cancel(request id)
    Daemon->>Shell: kill process group
    Daemon-->>Env: error aborted
    Env-->>Worker: operation aborted
```

取消不是“停止读取输出，让远端继续跑”。对于普通 `exec`，daemon 会杀掉整个进程组。这样 `bash -c 'tool & wait'` 不会留下后台子进程。

取消有两种语义：

- 普通 abort：请求以 `aborted` 结束，并杀掉进程组。
- `{ mode: "kill" }`：杀掉进程，但按被杀死进程的退出状态完成。

对于 kept terminal，取消 attachment 只表示断开观察，程序继续运行。

## Terminal 与 kept PTY

交互式终端和普通命令执行不同。PTY 要处理：

- 原始输出字节。
- 键盘输入。
- 窗口大小变化。
- 前台进程组。
- detach 与 reattach。

```mermaid
stateDiagram-v2
    [*] --> Running: openTerminal()
    Running --> Running: data / resize / write
    Running --> Detached: detach 或网络断开
    Detached --> Running: attachTerminal(from offset)
    Running --> Ended: 程序退出
    Detached --> Running: attach 后继续
    Detached --> [*]: closeTerminal()
    Ended --> [*]
```

`keep: { scope, tag? }` 让程序在 connection 结束后继续存在。holder 进程负责：

- 持有 PTY。
- 保存最后 4 MiB 输出。
- 记录绝对字节 offset。
- 让多个 attachment 重放和接收实时输出。
- 在程序退出后保留一段时间，直到被关闭。

这类似 `dtach` 或 `tmux` 的一部分能力。不要把它当成“无限历史”：超过保留窗口的旧输出会被跳过，客户端通过 offset 知道发生了 gap。

## `openProcess`：给协议程序用

MCP server 等程序使用 stdin/stdout 说协议，不需要终端 echo、行编辑或 ANSI 处理。`openProcess()` 提供普通管道：

```ts
const server = await openProcess(connection, {
  cwd: "/home/me/project",
  argv: ["npx", "-y", "@modelcontextprotocol/server-filesystem", "."],
  onStdout: (bytes) => parser.push(bytes),
});

server.write(`${JSON.stringify(initialize)}\n`);
```

它与 PTY 的差别：

| PTY | process |
|---|---|
| 交互式字符设备 | 原始 stdin/stdout/stderr 管道 |
| 支持窗口大小 | 不支持窗口大小 |
| 可 kept / attach | 生命周期绑定当前请求 |
| 输出通常含控制序列 | 字节按原样传输 |

进程退出时会杀掉它创建的进程组，避免 `npx` 留下实际 server 子进程。但 Unix 上主动 `setsid()` 的子进程可以逃出进程组，这是操作系统限制，不是“绝对容器”。

### exec、terminal、process 的取消边界不同

`exec` 被 abort 时，不能只停止读取输出：子进程可能仍在运行，必须结束进程组；少数情况下（如进程主动 fork 并脱离进程组）会逃出清理。

kept terminal 保留最后 4 MiB 输出并提供 absolute offset，是为了在长会话中既能显示最新内容，又能精确判断“读到哪了”，避免重复或漏读。

`openProcess()` 面向 MCP server 这类协议程序：结构化 stdin/stdout 比交互式 PTY 更合适；`openTerminal()` 则给人或 TUI 用。

## 安全边界

```mermaid
flowchart TB
    LocalSecrets["本地模型 API key<br/>Session 存储"]
    RemoteFS["远端文件系统"]
    RemoteSecrets["远端用户凭据与环境"]
    Daemon["远端 daemon"]
    AgentTools["Agent tools"]

    LocalSecrets -. "不自动复制" .-> RemoteFS
    AgentTools --> Daemon
    Daemon --> RemoteFS
    Daemon --> RemoteSecrets
    LocalSecrets --> AgentTools
```

需要明确的点：

- 本地凭据通常不会因为使用 SSH 而自动出现在远端。
- 远端 daemon 以远端登录用户权限运行。
- 工具能访问的远方文件，就是 daemon 进程能访问的文件。
- host key 校验防的是中间人，不是恶意远端管理员。
- PTY 和 process 都会真实执行程序，不是模拟环境。

部署时不要以 root 运行 daemon，也不要把无关密钥放进远端可读目录。

## 源码阅读路径

建议按以下顺序：

1. `packages/env/README.md`
2. `packages/env/docs/semantics.md`
3. `packages/env/docs/protocol.md`
4. `packages/env/src/connection.ts`
5. `packages/env/src/remote-execution-env.ts`
6. `packages/env/src/local-execution-env.ts`
7. `packages/env/src/terminal.ts`
8. `packages/env/daemon/src/`

先看类型和导出，再看 SSH 检测与部署，最后看 frame 编解码。不要从 Rust 入口一路硬读所有模块。

## 常见误解

### 误解 1：`RemoteExecutionEnv` 会把整个 Node 进程搬到远端

不会。它只发送协议操作。Durable、模型选择和会话仍可在本地。

### 误解 2：daemon 每次连接都重新上传

不会。它按 SHA-256 命名，已存在且校验通过时复用；源码 checkout 才需要你手动构建。

### 误解 3：SSH 断开就会杀死所有远端工作

普通命令会随 daemon 连接结束而停止；kept terminal 则由 holder 继续持有，除非显式关闭或 holder 被杀。

### 误解 4：host key 校验能证明远端代码可信

不能。它只证明你连接的是预期的主机 key。远端管理员仍可运行任意代码和读取远端数据。

## 自测

1. 为什么协议需要先输出 `PI-ENV <token>` 同步行？
2. `Connection` 和 `RemoteExecutionEnv` 各负责什么？
3. 普通 `exec` 被 abort 时，为什么不能只停止读取输出？
4. kept terminal 的最后 4 MiB 输出和 absolute offset 解决什么问题？
5. `openProcess()` 为什么比 `openTerminal()` 更适合 MCP server？
6. 在哪些情况下一个远端子进程可能逃出进程组清理？

7. 为什么 `exec` 取消时不能只停止读取输出？
8. kept terminal 为什么同时需要尾部输出和 absolute offset？

### 参考答案

::: details 第 1 题 · 同步行与 shell 噪声
SSH 启动 shell 时，用户的 shell 配置文件可能先打印 banner 等内容，客户端不能把 stdout 的第一个字节当作协议数据。daemon 因此先写一行 `PI-ENV <token>\n`，客户端丢弃这行之前的所有输出，之后才按 frame 解析。

`<token>` 同时验证对端确实是用预期 token 启动的 daemon。少了同步行，任何启动脚本输出都会让 frame 解码错位；少了 token，客户端无法区分“连到了错误的进程”和“收到了合法响应”。
:::

::: details 第 2 题 · 连接层与执行环境分工
`Connection` 管理到 daemon 的一条字节流：它可以用 `command` 启动 `pi-env serve --token <hex>`，也可以用 `transport` 接入任意双向字节通道，并负责 framing、取消、ping、断线和新 daemon 启动；关闭时只结束自己启动的资源。

`RemoteExecutionEnv` 实现 Durable 的 `ExecutionEnv`，把上层的文件与命令 API 翻译成 daemon 请求，并带上 `id` 与 `cwd`。工具代码只面向 `ExecutionEnv`，不需要知道目标是本机 `NodeExecutionEnv` 还是远端。
:::

::: details 第 3 题 · abort 与进程组清理
只停止读取输出，远端进程仍在跑：它可能继续写文件、占用 GPU，`bash -c 'tool & wait'` 留下的子进程也会变成孤儿。因此普通 `exec` 被 abort 时，客户端向 daemon 发 `cancel(request id)`，daemon 杀掉整个进程组，请求以 `aborted` 结束。

这与 `{ mode: "kill" }` 不同：后者杀进程但按被杀死进程的退出状态完成。kept terminal 又是另一回事，取消 attachment 只表示断开观察。
:::

::: details 第 4 题 · 保留终端的重放窗口
holder 进程持有 PTY，保存最后 4 MiB 输出和绝对字节 offset。客户端断线或 `detach` 后，可以用 `attachTerminal(from offset)` 重放这段时间的输出并继续接收实时数据，多个 attachment 互不干扰。

它解决的是“短暂离开后还能接上”的问题，而不是无限历史：超过保留窗口的旧输出会被跳过，客户端通过 offset 的跳跃知道发生了 gap。没有 offset，重连后无法区分重复输出和真正的新输出。
:::

::: details 第 5 题 · 协议进程为何不用 PTY
MCP server 通过 stdin/stdout 交换 JSON-RPC，不需要终端 echo、行编辑、窗口大小或 ANSI 控制序列。`openProcess()` 给的是原始 stdin/stdout/stderr 管道，字节按原样传输，`onStdout` 直接喂给 parser。

`openTerminal()` 面向人机交互：PTY 是字符设备，会回显输入、支持 resize，输出通常带控制序列，还涉及前台进程组。用 PTY 跑协议程序会污染数据流。process 的生命周期绑定当前请求，也符合 MCP server 的从属关系。
:::

::: details 第 6 题 · 逃出进程组的边界
daemon 清理的前提是子进程仍在它创建的进程组里。Unix 上主动调用 `setsid()` 的程序会建立新会话、脱离原进程组，从而逃过 `kill` 进程组的清理；这是操作系统语义，不是 `pi-env` 的漏洞。

此外，daemon 崩溃、连接被强行切断而 holder 也不存在时，普通命令可能遗留；kept terminal 则由 holder 继续持有，直到显式 `closeTerminal()` 或 holder 被杀。所以它接近 `dtach`/`tmux`，但不是绝对容器。
:::


::: details 第 7 题 · 不读不等于不运行

停止读取只是客户端不再消费 stdout，远端进程可能继续执行并产生副作用。取消必须传达给远端并终止进程组，否则会留下孤儿进程。

排查时要确认进程树是否真的退出，尤其是会派生子进程的 shell 命令。

:::

::: details 第 8 题 · 一个给内容，一个给位置

尾部 4 MiB 让 UI 能立刻展示最近输出，不必下载整个历史；absolute offset 给出全局位置，让后续订阅能从准确断点继续。

只有内容没有偏移，会重复或漏读；只有偏移没有内容，首次展示要额外往返。两者配合是长输出场景的常见设计。

:::


## 练习

1. 用 `scanHostKey()` 和 `acceptHostKey()` 写一个“首次连接前人工确认 fingerprint”的流程伪代码。
2. 画出 `sshConnection()` 的 lazy 初始化流程：首次操作、失败、再次尝试。
3. 比较 `exec`、PTY、`process` 三种执行方式对 stdin/stdout 的要求。
4. 阅读协议文档中 `hello.features`，说明为什么客户端必须先检查 feature 再调用 `listFiles` 或 `process`。
5. 设计一个部署检查清单，覆盖 daemon 哈希、host key、远端权限和清理策略。

## 下一章

下一章进入 `packages/schema`：模型产生的 JSON 参数如何被约束、校验、转换和解释错误。
