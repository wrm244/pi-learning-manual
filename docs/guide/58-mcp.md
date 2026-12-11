---
title: "第 58 章 MCP 客户端与工具暴露"
description: "Model Context Protocol（MCP）让 Agent 通过统一协议访问外部工具和资源。本章解释 Pi 如何连接 MCP Server、如何把远端工具变成模型可调用的工具，以及为什么“连接成功”不等于“模型一定看得见工具”：…"
---

# 第 58 章 MCP 客户端与工具暴露

## 本章目标

Model Context Protocol（MCP）让 Agent 通过统一协议访问外部工具和资源。本章解释 Pi 如何连接 MCP Server、如何把远端工具变成模型可调用的工具，以及为什么“连接成功”不等于“模型一定看得见工具”：

- MCP 的 transport、initialize、tools/list 和 tools/call 各做什么。
- Pi 的 `McpClient` 如何管理连接、请求 ID、超时和关闭。
- 工具名为什么变成 `mcp__<server>__<tool>`。
- `codemode`、`deferred`、`direct`、`hidden` 四种暴露模式的区别。
- 配置从哪里加载，项目 trust 为什么重要。
- MCP 结果如何转换成 Agent 的消息内容。

## 前置知识

建议先读第 14、16、20、25、27、41、44、57 章。你需要知道 JSON、async/await、子进程、Streamable HTTP、工具调用和扩展生命周期。

## 关键术语

| 术语 | 含义 |
|---|---|
| MCP Server | 提供 tools、resources 等能力的外部进程或 HTTP 服务 |
| MCP Client | Pi 内部连接 Server、发送 JSON-RPC 请求的一端 |
| transport | 传输方式，例如 stdio 或 Streamable HTTP |
| tool exposure | 工具如何被模型发现和调用 |
| JSON-RPC | MCP 的请求、响应与通知消息格式 |
| deferred | 先由 `tool_search` 发现，再声明给模型 |
| direct | 直接声明给模型的工具 |

## 为什么需要 MCP

如果每个外部系统都要求 Pi 写一套专用代码，Pi 就要不断适配文件系统、搜索、浏览器、数据库、项目管理等工具。MCP 把这些集成抽象成统一协议：

```mermaid
flowchart LR
    Model["LLM"] --> Pi["Pi Agent"]
    Pi --> Client["McpClient"]
    Client -->|"stdio JSON-RPC"| Local["本地 MCP Server"]
    Client -->|"HTTP JSON-RPC"| Remote["远程 MCP Server"]
    Local --> Tools1["tools / resources"]
    Remote --> Tools2["tools / resources"]
```

Pi 只实现协议客户端，Server 由第三方或项目自己提供。新增能力通常只需要改配置，不需要改 Pi 源码。

## 源码位置

```text
packages/mcp/src/
packages/mcp/README.md
packages/coding-agent/docs/mcp.md
packages/coding-agent/src/core/extensions/
```

`@earendil-works/pi-mcp` 是独立客户端，不依赖官方 MCP SDK。Pi 的 coding-agent 再用扩展把 MCP 工具接入 Agent 工具系统。

## 一次连接的完整链路

```mermaid
sequenceDiagram
    participant Pi as Pi session
    participant Ext as MCP extension
    participant C as McpClient
    participant S as MCP Server
    Pi->>Ext: session_start
    Ext->>Ext: 读取 mcp.json 并校验配置
    Ext->>C: new McpClient(...)
    Ext->>C: connect(transport)
    C->>S: initialize
    S-->>C: server capabilities
    C->>S: tools/list
    S-->>C: tool definitions
    C-->>Ext: tool list
    Ext->>Pi: 注册 AgentTool
    Pi->>C: callTool(...)
    C->>S: tools/call
    S-->>C: CallToolResult
    C-->>Pi: 转换后的 tool result
```

启动连接在后台发生。某个 Server 连接较慢时，不应当阻塞所有本地工具；但第一批请求如果真的需要 `direct` 工具，就会为这些 Server 等待。

## transport

Pi 支持：

- stdio：启动本地子进程，通过 stdin/stdout 交换 JSON-RPC。
- Streamable HTTP：向一个 URL 发请求，可使用 SSE 流式返回。
- pipe：面向已有文件描述符或测试场景的传输。
- 内存 transport：用于测试，不启动真实进程。

Pi 不支持旧式 HTTP+SSE transport。一个 Server 如果文档只给 `/sse`，通常也支持 `/mcp` 的 Streamable HTTP，可以改用后者。

stdio 配置中的 `command` 是一个可执行文件，`args` 是参数数组，不是 shell 字符串：

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "."]
    }
  }
}
```

这里不会经过 shell，所以 `|`、`&&`、通配符不会被 shell 解释。需要 shell 行为时，应由 Server 自己处理，而不是把整条 shell 命令塞进 `command`。

## 配置加载

用户级配置：

```text
~/.pi/agent/mcp.json
```

项目级配置：

```text
.pi/mcp.json
```

项目配置只有在项目被 trust 后才读取。同名项目项会覆盖用户项。项目项如果只写 `enabled`、`exposure` 或 `toolExposure`，可以只覆盖这些字段，保留用户项的 `command`、`env` 等连接信息。

常用的添加命令：

```bash
pi mcp add filesystem -- npx -y @modelcontextprotocol/server-filesystem .
pi mcp add docs --url https://example.com/mcp --bearer-token-env-var DOCS_TOKEN
pi mcp list
```

`pi mcp list` 会真正尝试连接启用的 Server。连接失败时退出码非零，适合放进部署前检查。

## 名称如何变成工具名

MCP Server 名只能包含字母、数字、`_` 和 `-`。工具名会变成：

```text
mcp__<server>__<tool>
```

工具名中不属于字母、数字、`_` 的字符替换成 `_`。如果替换后发生冲突，会加 hash 后缀避免两个工具互相覆盖。

这个命名有两个目的：

1. 避免多个 Server 的同名工具冲突。
2. 让 Agent 的工具名可以明确追溯到 Server 和原始工具。

模型看到的 `mcp__github__search_code`，可以拆成 Server `github` 和工具 `search_code`。Codemode 中因为 JavaScript 标识符规则，可能进一步写成 `tools.mcp__github__search_code(...)`。

### MCP 像给 Pi 装通用插座

| 概念 | 类比 | 在 Pi 里 |
|---|---|---|
| MCP Server | 外部电器 | 提供 tools、resources 的独立进程或服务 |
| MCP Client | 插座转换器 | `McpClient` 发起 JSON-RPC 请求 |
| transport | 插口类型 | stdio、Streamable HTTP 等 |
| tool exposure | 说明书给不给模型看 | direct / deferred / 关闭等模式 |

“连接成功”只说明插座通电：Server 的进程起来了、协议握上了手。模型能不能看见工具，还要看名称映射与暴露模式——这是排查“工具怎么不出现”的第一条分界线。

## 四种暴露模式

连接一个 MCP Server 并不代表它的所有工具都会直接占用模型上下文。Pi 提供四种模式：

| 模式 | 模型是否直接看到 | 调用方式 | 适用场景 |
|---|---|---|---|
| `codemode` | 默认不直接声明 | Code Mode 中通过 `tools.*` 调用 | 工具多、输出大、适合组合 |
| `deferred` | 先不声明 | `tool_search` 找到后声明 | 大型工具集，按需发现 |
| `direct` | 直接声明 | 像内置工具一样调用 | 小工具集、高频使用 |
| `hidden` | 不声明 | 不暴露 | 禁用或暂时不可用 |

`codemode` 是默认值。这样模型不会在每一轮请求里携带大量 MCP schema，尤其适合同时连接多个 Server 的情况。

可以为单个工具覆盖模式：

```json
{
  "mcpServers": {
    "github": {
      "exposure": "deferred",
      "toolExposure": {
        "search_code": "direct",
        "get_*": "codemode",
        "delete_*": "hidden"
      }
    }
  }
}
```

精确名称优先于通配模式；多个通配模式匹配时，先出现的获胜。模式只会改变“如何被发现和调用”，不会改变 MCP Server 本身的权限。

## tool_search 与 codemode 的协作

```mermaid
flowchart TD
    S["MCP Server 连接"] --> E{"exposure"}
    E -->|codemode| C["进入 codemode 命名空间"]
    E -->|deferred| D["进入 tool_search 索引"]
    E -->|direct| T["直接加入模型工具声明"]
    E -->|hidden| H["注册但不可达"]
    C --> Script["模型编写 JS 脚本"]
    D --> Search["tool_search 查询"]
    Search --> Next["下一轮声明匹配工具"]
    Script --> Call["tools.<name>(args)"]
    T --> Native["模型直接 tool call"]
    Call --> MCP["McpClient.callTool"]
    Next --> MCP
    Native --> MCP
```

`tool_search` 会根据名称和描述找工具，找到后把匹配工具的 schema 放进下一轮模型请求。`codemode` 则不让模型直接“看见”每个工具，而是让模型写脚本调用。两者都通过正常工具管线执行，因此权限拦截、结果转换和错误处理仍然有效。

## `McpClient` 的最小用法

```ts
import { McpClient } from "@earendil-works/pi-mcp";

const client = new McpClient({ name: "my-client", version: "1.0.0" });

try {
  await client.connect(transport);
  const tools = await client.listTools();
  console.log(tools.map((tool) => tool.name));

  const result = await client.callTool("search", { query: "MCP" });
  console.log(result.content);
} finally {
  await client.close();
}
```

`connect()` 完成初始化和能力协商，`listTools()` 拉取工具声明，`callTool()` 发起一次实际调用，`close()` 必须放在 `finally` 中。真实 transport 的构造方式取决于你使用 stdio 还是 HTTP，不能把上面当成完整可运行的 transport 初始化代码。

## 工具结果如何进入模型

MCP 的 `CallToolResult.content` 可能包含文本、图片、嵌入资源等。Pi 会将它转换成 Agent 能理解的内容块。文本是常规模型输入；图片会按支持的格式传递；结构化结果可以保留在 details 或 `structuredContent` 中。

文本结果过大时，Pi 会保留首尾并在中间截断，把完整文本写到临时文件。这样模型仍能看到关键上下文，又不会因为一次工具输出耗尽整个上下文窗口。

工具调用失败、Server 返回 `isError` 或协议错误时，最终应以 `isError: true` 的 tool result 回到 Agent。不要假设 MCP 失败会自动重试；连接层面只对部分网络错误和 408、429、5xx 做有限重试，工具调用本身可能产生副作用，不能盲目重放。

### direct 与 deferred 怎么选

| 模式 | 模型何时知道工具 | 上下文成本 | 适用 |
|---|---|---|---|
| direct | 请求一开始就声明工具 schema | 高（每次请求都带） | 少量高频工具 |
| deferred | 先用 `tool_search` 发现，再按需声明 | 低，多一次查找 | 工具多但很少用 |
| 关闭/通配过滤 | 不暴露特定工具 | 无 | 安全隔离、最小权限 |

名称是路由与防冲突的关键：同名工具会互相覆盖，所以通常把 Server 名与工具名组合。安全策略应显式白名单——想让 `search` 可见、让 `delete_repo` 完全不可达，就不要把后者声明给模型。

## 超时与重连

配置中的 `timeout` 是每次请求的超时，默认 60 秒。协议进度通知可以重置计时。这个值与 `McpClient` 内部默认超时属于不同层，排查时要看清错误来自哪一层。

HTTP 连接遇到瞬时网络错误或可重试状态码，会重试有限次数。连接断开后下一次调用再尝试恢复。stdio Server 关闭时会先关 stdin，再发 `SIGTERM`，必要时对进程组发 `SIGKILL`，防止 `npx` 或 `uvx` 包装进程留下子进程。

## Resource

MCP 不只提供 tools，也可能提供 resources。Pi 把常用资源能力包装成工具：

```text
list_mcp_resources
list_mcp_resource_templates
read_mcp_resource
```

这些工具也有正常的参数 schema 和权限边界。读取资源时遇到网络错误和 408、429、5xx 会重试；读取成功的内容仍要按大小限制处理。

## 安全边界

- MCP Server 是独立进程或远程服务，它的代码不在 Pi 的内部工具白名单里。
- 对 stdio Server 来说，它继承启动用户的系统权限。
- 对远程 Server 来说，你的查询和工具参数会离开本机。
- Bearer token、OAuth token 和环境变量展开值都可能被日志或错误信息暴露，不能把秘密写进可提交的项目配置。
- 项目 MCP 配置需要 trust，但 trust 只表示你允许项目加载配置，不等于 Server 被沙箱隔离。
- MCP 工具调用最好经过扩展 permission hooks 审查，尤其是删除、部署、转账等有副作用的工具。

## 常见误解

1. “连接成功就会直接出现在模型工具列表里”。默认 `codemode` 模式不会直接声明。
2. “MCP 会自动理解我的工具并重试”。协议只描述能力，重试和业务幂等要由调用方设计。
3. “项目 trust 等于沙箱”。trust 是加载许可，不是系统调用隔离。
4. “工具名只是显示用”。名称是 Agent 路由和避免冲突的关键。
5. “Server 断开就杀掉整个 Pi”。Pi 会把 Server 标记为断开，后续需要时再尝试。

## 自测与练习

1. 画出从 `mcp.json` 到模型 tool call 的链路，标出 `McpClient` 和扩展的位置。
2. 一个 Server 有 `search`、`delete_repo` 两个工具，如何让搜索直接声明，但删除完全不可达？
3. 说明为什么默认使用 `codemode` 能减少上下文开销。
4. 为什么不应当把 `npx` 命令写成 `"command": "npx -y some-server"`？
5. 读取一个不存在资源的错误，应该表现成 tool result 还是让整个 Agent 崩溃？

6. 为什么 Server 名称经常要参与工具名？
7. 为什么 `npx -y some-server` 不宜写成单个 command 字符串？

### 参考答案

::: details 第 1 题 · 从配置到工具调用的链路
链路分四段，扩展是中间人：`session_start` 时扩展读取 `~/.pi/agent/mcp.json`（项目级 `.pi/mcp.json` 需 trust 后才读），校验配置后 `new McpClient(...)`，再 `connect(transport)` 走 `initialize` 与 `tools/list` 拿到工具声明。

扩展把这些声明注册成 `AgentTool`，名字为 `mcp__<server>__<tool>`。模型侧按 exposure 决定发现方式：`direct` 直接进工具声明，`deferred` 经 `tool_search` 下一轮声明，`codemode` 进 `tools.*` 命名空间。模型产生调用后，Agent 工具管线执行 `callTool()`，客户端发 `tools/call`，`CallToolResult` 被转换成 tool result。
:::

::: details 第 2 题 · 精确名与通配的优先级
在 server 的 `toolExposure` 里写精确名与通配：

```json
{ "exposure": "codemode", "toolExposure": { "search": "direct", "delete_*": "hidden" } }
```

规则是精确名称优先于通配模式，多个通配都匹配时先出现的获胜。`hidden` 的工具仍会注册，但模型不声明也调用不到，因此“完全不可达”。

要记住暴露模式只改变“如何被发现和调用”，不改变 Server 自身权限；`delete_repo` 的安全仍应靠 permission hooks 与 Server 侧鉴权，而不是靠 `hidden`。
:::

::: details 第 3 题 · codemode 为什么省上下文
每一个直接声明的工具都要把完整名称、描述和参数 schema 放进**每一轮**模型请求。同时连多个 Server 时，这部分固定开销会反复计费，而且大部分工具在一轮任务里根本用不到。

`codemode` 默认不声明工具，模型改为写一段 JavaScript 用 `tools.*` 调用，只有脚本最终输出回到上下文，中间的大结果留在沙箱里被过滤汇总。代价是模型要先会写脚本，所以小工具集用 `direct` 更直接。
:::

::: details 第 4 题 · command 不是 shell 字符串
stdio 配置里 `command` 是可执行文件，`args` 是参数数组，Pi 不经过 shell 直接 spawn。写成 `"command": "npx -y some-server"` 时，整串会被当成一个可执行文件名去找，启动直接失败。

正确写法是 `"command": "npx", "args": ["-y", "some-server"]`。同理，`|`、`&&`、通配符都不会被 shell 解释；确实需要 shell 行为时应由 Server 自己处理，而不是把整条命令塞进 `command`。
:::

::: details 第 5 题 · 错误应回到模型而不是崩溃
资源不存在属于一次工具调用的业务失败。正确做法是返回 `isError: true` 的 tool result，让模型看到错误文本并决定换路径或向用户说明；直接抛到进程层会让整个 Agent 崩掉，用户丢失上下文。

MCP 连接层只对部分网络错误和 408、429、5xx 做有限重试，工具调用本身可能产生副作用，不能盲目重放。把失败降级成结果、把“是否重试”留给模型和调用方，是这套设计的默认分工。
:::


::: details 第 6 题 · 防止不同 Server 的工具重名

两个 Server 都可能提供 `search` 或 `read`。如果只用工具原名，后注册的可能覆盖先注册的，模型调用时会路由到错误的 Server。

组合 Server 名能保持唯一，也让错误信息里能看出工具来自哪个服务，便于排查。

:::

::: details 第 7 题 · 参数数组不会启动 shell 解析

把整条命令写成一个字符串，启动器可能通过 shell 解析，带来空格、引号和注入风险；写成 `command` 加 `args` 数组，参数会原样传给进程。

另外，`-y` 会自动下载包，版本不固定且需要网络，生产环境应固定版本或本地安装后再启动。

:::


## 下一章

下一章进入 Codemode：模型不再逐个调用工具，而是生成一段 JavaScript，在隔离的 QuickJS 中组合多个工具调用。
