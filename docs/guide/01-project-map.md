---
title: "第 1 章 仓库地图与核心概念"
description: "认识 Pi 仓库的目录结构、各包职责、核心术语和一次请求的完整数据流。读完后，你应能判断一个功能大概属于哪个包，不再把整个仓库看成黑箱。"
---

# 第 1 章 仓库地图与核心概念

## 本章目标

认识 Pi 仓库的目录结构、各包职责、核心术语和一次请求的完整数据流。读完后，你应能判断一个功能大概属于哪个包，不再把整个仓库看成黑箱。

## 仓库是什么

根目录的 `package.json` 显示这是一个 npm workspaces monorepo：

```json
{
  "type": "module",
  "workspaces": ["packages/*", "apps/*"],
  "engines": { "node": ">=22.19.0" }
}
```

三个事实很重要：

- `"type": "module"`：`.js` 文件按 ES Module 解释，使用 `import`/`export`。
- `packages/*` 和 `apps/*` 都是独立 workspace，各自有 `package.json`。
- 根目录负责统一构建、检查、测试和发布，不把所有代码塞进一个包。

## 顶层目录

```text
pi/
├── packages/          可发布、可复用的库与运行时
├── apps/              实验性或部署型应用
├── examples/          示例（部分包内也有 examples）
├── scripts/           构建、检查、发布辅助脚本
├── docs/              仓库级文档、设计说明和示例
├── package.json       根 workspace 配置
├── tsconfig.json      TypeScript 根配置
└── test.sh            非 e2e 测试入口
```

读源码时，先分清楚“库”和“应用”：

- `packages` 是能力层，通常有明确导出。
- `apps` 是组装层，可能依赖多个包，也可能处于实验状态。
- `docs` 和 README 是使用说明，不一定与最新实现完全同步；最终以源码为准。

## 核心包

| 包 | 作用 | 学习优先级 |
|---|---|---|
| `packages/ai` | 模型类型、Provider、认证、流式 API、模型目录 | 高 |
| `packages/agent` | 低层 Agent Loop、工具执行、事件、Agent 类 | 最高 |
| `packages/coding-agent` | Pi CLI、Session、内置工具、扩展、TUI、RPC、SDK | 最高 |
| `packages/tui` | 终端 UI 组件与差分渲染 | 中 |
| `packages/mcp` | MCP 客户端与传输 | 中 |
| `packages/codemode` | QuickJS 沙箱内执行模型生成的 JavaScript | 中 |
| `packages/durable` | 可恢复的持久化 Agent 运行时，Experimental | 进阶 |
| `packages/chord` | 跨进程对象运行时、插件、热重载 | 进阶 |
| `packages/env` | 远程执行环境与 Rust daemon | 进阶 |
| `packages/schema` | JSON Schema 构建与校验 | 基础工具 |
| `packages/telemetry` | 显式遥测契约 | 基础工具 |

### `packages/ai`

它回答“怎样和模型说话”：

- 消息是什么形状。
- 一个模型有哪些能力、上下文窗口和价格。
- 如何把请求转换成某个 Provider 的协议。
- 如何解析流式事件。
- 如何保存和解析凭证。

它不负责 Agent 循环，也不负责 Session 文件。它只提供模型访问能力。

### `packages/agent`

它回答“模型和工具如何循环”：

- 接收消息和工具。
- 调用 `StreamFn`。
- 发出 `message_start`、`tool_execution_start` 等事件。
- 执行工具并把结果写回上下文。
- 处理 steering、follow-up、取消和 turn 结束决策。

它尽量不依赖具体 UI、文件格式或 Provider 实现。

### `packages/coding-agent`

它是用户实际运行的 Pi：

- 解析命令行参数。
- 加载配置、凭证、模型、扩展、Skill、Prompt Template。
- 创建 `AgentSession`。
- 提供内置工具。
- 把 Agent 事件渲染成 TUI、JSON 或 RPC。
- 把消息持久化为 Session 文件。
- 导出 SDK API。

可以把它理解为“把 `ai` 和 `agent` 组装成产品”的包。

### `packages/tui`

它提供终端 UI 基础设施：

- 组件渲染。
- 差分刷新。
- 键盘、鼠标、焦点、Overlay。
- Markdown、编辑器、选择列表等组件。

它不决定 Agent 逻辑，只负责把状态显示到终端。

## 应用

### `apps/p4`

目标是“一人一个 Pi 服务”。每个 session 运行在独立 worker 中，基于 Chord 和 Durable。它要求比根仓库更高的 Node 版本，属于高级全栈案例。

### `apps/p2`

实验性 Web UI，README 明确标注 prototype。它适合观察“浏览器如何驱动 Pi”，但不应当作稳定主干。学习时先掌握 `packages/coding-agent`，再看 p2。

## 一次请求的完整数据流

下面是最小化、但概念完整的链路：

```mermaid
flowchart TD
    U["1. 用户在 TUI 输入"] --> Main["2. main.ts 解析参数并创建 Runtime"]
    Main --> Prompt["3. AgentSession.prompt()<br/>处理扩展命令 / Skill / 模板"]
    Prompt --> Prep["4. 准备运行，必要时 Compaction"]
    Prep --> Branch["5. 从 SessionManager 取当前分支"]
    Branch --> System["6. 组装 System Prompt / 工具声明 / 项目上下文"]
    System --> Agent["7. Agent.prompt() 启动 agentLoop"]
    Agent --> AI["8. 通过 StreamFn 调用 pi-ai"]
    AI --> Stream["9. Provider 返回文本与 toolCall"]
    Stream --> Tool["10-11. 执行 read 工具并生成 toolResult"]
    Tool --> Back["12. toolResult 加回消息数组"]
    Back --> Again["13-14. 再次调用模型并得到最终文本"]
    Again --> Store["15. 追加消息和状态 entry"]
    Store --> UI["16. TUI 收到事件并更新界面"]
```

注意第 8 步和第 13 步：模型不是“执行一次函数就结束”，而是在工具结果返回后再次被调用。

### 跟着做：用一张表定位任意功能

地图不是用来背的，是用来查的。读源码遇到一个行为时，按下面三步定位：先判断它属于哪一层，再进对应包，最后用 `rg` 搜符号。

| 你想知道的事 | 先去哪个包 | 再找什么符号 |
|---|---|---|
| 请求怎么发给模型 | `packages/ai` | `StreamFn`、Provider 的 `stream` 方法 |
| 工具调用后为什么再问一次模型 | `packages/agent` | `agentLoop`、`finishTurn` |
| 为什么弹出“是否信任项目” | `packages/coding-agent` | 信任 / settings 相关入口 |
| 终端里那块区域怎么画出来 | `packages/tui` | 组件与差分渲染 |
| `.pi/settings.json` 怎么加载 | `packages/coding-agent` | 配置加载入口 |
| `agent_settled` 在哪里发出 | `packages/coding-agent` | `rg -n "agent_settled" src` |

定位练习（不需要真跑模型）：用 `rg -n "tool_execution_end" packages` 搜一遍，看看它从哪个包发出、哪些包监听。能回答“谁发、谁收”，就算会用这张地图了。搜不到时也别慌——某个事件可能只在一种运行模式下出现，换关键词再试。

## 六个核心概念

### AgentMessage

Agent 内部的消息类型。它可以包含标准 LLM 消息，也可以包含扩展自定义的消息。模型不能直接理解所有 `AgentMessage`，所以请求前要经过 `convertToLlm` 转换。

### Message

`packages/ai` 定义的模型可见消息：

```text
system | user | assistant | toolResult
```

只有这四类会进入 Provider 请求。

### Tool Call

助手消息中的一种内容块。模型输出“我想调用 `read`，参数是 `{ path: "package.json" }`”，宿主验证参数并执行工具。

### Tool Result

工具执行结果，作为 `toolResult` 消息回到模型。它必须带上对应的 `toolCallId`，否则模型无法把结果和请求对应起来。

### Session

Pi 对一次对话的完整记录，包括消息、模型切换、Compaction、扩展状态等。它是追加式树结构，不是简单的消息数组。

### Event

运行过程中发出的通知，例如：

```text
agent_start
turn_start
message_start
message_update
tool_execution_start
tool_execution_end
agent_end
agent_settled
```

TUI、JSON 模式、RPC 和 SDK 都通过事件观察运行，而不是直接读内部变量。

### 把一次请求摊开成具体数据

概念容易混，是因为它们停留在名词层面。把第 5 步到第 12 步摊成真实结构，边界就清楚了。一次“读取 package.json”的请求，消息数组大致长这样（字段名以实际版本为准，重点是形状）：

```json
[
  { "role": "system", "content": "你是 Pi……" },
  { "role": "user", "content": "读一下 package.json" },
  {
    "role": "assistant",
    "content": [
      { "type": "text", "text": "" },
      { "type": "toolCall", "id": "call_1", "name": "read", "arguments": { "path": "package.json" } }
    ],
    "stopReason": "toolUse"
  },
  {
    "role": "toolResult",
    "toolCallId": "call_1",
    "content": [{ "type": "text", "text": "{ \"name\": \"pi\" ... }" }]
  }
]
```

读这张表时抓住三点：

1. `assistant` 消息里可以同时有 `text` 和 `toolCall` 内容块。`toolCall` 表示“请求宿主执行”，不是“已经执行完”。
2. `toolResult` 必须带 `toolCallId: "call_1"`，模型靠它把结果和请求配对。ID 对不上，下一轮请求就会被 Provider 拒绝，或模型答非所问。
3. 这四条消息都在 `packages/ai` 的 `Message` 形状内。而 `AgentMessage` 还可能包含只给 UI 看的自定义消息，请求前由 `convertToLlm` 过滤掉——这就是“内部消息必须转换”的原因。

模型拿到第 4 条后再次被调用，才产生最终文本。所谓“循环”，就是这条消息数组不断变长、模型被反复调用的过程。把这张结构抄到纸上，后面读 `agentLoop` 时它会反复出现。

## 为什么需要两层 Agent

`packages/agent` 提供通用循环，`packages/coding-agent` 提供产品能力。这种分层有三个好处：

1. 低层循环可以独立测试，不依赖终端和文件系统。
2. Provider 可以替换，不改变 Agent 控制流。
3. 产品层可以增加 Session、扩展、工具和 UI，而不污染核心循环。

读源码时，看到某个行为要问两个问题：

- 这是“循环本身”的职责，还是“产品编排”的职责？
- 它是在 `packages/agent` 还是 `packages/coding-agent` 实现？

例如，“工具执行完再调用模型”属于循环；“把工具结果写入 JSONL 文件”属于产品层。

## 稳定与实验

仓库中不是所有包都同等稳定。阅读 README 和源码注释时注意：

- `packages/durable` 标注 Experimental。
- `apps/p2` 标注 prototype，可能被替换。
- `apps/p4` 依赖较新的 Node 和 Chord 设计，使用前先读其文档。

学习时可以先读实验代码，但不要把实验 API 写进长期项目，也不要把实验实现当作当前稳定行为。

## 构建顺序

根 `npm run build` 的顺序是：

```mermaid
flowchart LR
    Telemetry["telemetry"] --> Schema["schema"]
    Schema --> Chord["chord"]
    Chord --> TUI["tui"]
    TUI --> Codemode["codemode"]
    Codemode --> MCP["mcp"]
    MCP --> AI["ai"]
    AI --> Durable["durable"]
    Durable --> Env["env"]
    Env --> Agent["agent"]
    Agent --> CodingAgent["coding-agent"]
```

这不是随便排的。后构建的包可能导入前面包的产物。读构建错误时，先检查依赖包是否已经构建。

## 源码阅读入口

建议从这些文件开始：

```text
packages/agent/src/agent-loop.ts
packages/agent/src/agent.ts
packages/agent/src/types.ts
packages/ai/src/types.ts
packages/coding-agent/src/main.ts
packages/coding-agent/src/core/agent-session.ts
packages/coding-agent/src/core/session-manager.ts
packages/coding-agent/src/core/sdk.ts
```

不要一上来读完整文件。先搜索导出类型和函数名，再读调用链。

## 自测

1. `packages/ai` 和 `packages/agent` 的职责边界是什么？
2. 为什么 `AgentMessage` 需要转换成 `Message`？
3. Tool Call 与普通文本内容有什么区别？
4. Session 为什么不是简单的消息数组？
5. `p2` 和 `p4` 为什么不适合作为初学主线？
6. 根构建顺序中，为什么 `agent` 在 `ai` 之后？

7. `toolCallId` 对不上会发生什么？为什么它不能省略？
8. 想查“是谁监听了 `tool_execution_end` 事件”，你会用什么命令、从哪个包开始？
### 参考答案

::: details 第 1 题 · ai 与 agent 包的职责边界
`packages/ai` 只回答“怎样和模型说话”：消息是什么形状、模型有哪些能力和上下文窗口、如何把请求转换成某个 Provider 的协议、如何解析流式事件、如何保存凭证。它不负责 Agent 循环，也不写 Session 文件。

`packages/agent` 回答“模型和工具如何循环”：接收消息和工具、调用 `StreamFn`、发 `message_start` / `tool_execution_start` 等事件、执行工具并把结果写回上下文、处理 steering / follow-up 与 turn 结束决策。

一句话：`ai` 是模型访问层，`agent` 是控制流层；二者都不该知道 TUI 怎么画、JSONL 怎么写。
:::

::: details 第 2 题 · 内部消息为何要转成 LLM 消息
`AgentMessage` 是 Agent 内部的消息类型，可以包含扩展自定义的消息，例如只给 UI 看的提示或自定义角色。模型只认识 `system`、`user`、`assistant`、`toolResult` 四类 `Message`。

所以请求前必须经过 `convertToLlm`：过滤掉模型不该看到的 UI-only 消息，把自定义角色映射到四类之一，并规范化结构。跳过这一步，Provider 会收到不认识的 `role`，请求直接失败；或者把内部提示泄露给模型，改变行为。
:::

::: details 第 3 题 · Tool Call 与文本块的区别
Tool Call 是 assistant 消息里的一种内容块（`type: "toolCall"`），带 `id`、`name`、`arguments`，`stopReason` 为 `toolUse`。它表达“请宿主执行某个工具”，本身不是已经发生过的操作。

普通文本块是给用户看的最终内容，`stopReason` 通常是 `stop`。宿主只对 Tool Call 做查找工具、校验参数、执行，并把结果以 `toolResult` 消息（带同一个 `toolCallId`）送回模型。模型不能直接读写文件或启动进程，这是本章强调的核心边界。
:::

::: details 第 4 题 · Session 为何不是消息数组
Session 是追加式树结构：每个 entry 有 `id` 和 `parentId`，可以分支、回退，当前 `leafId` 指向活动路径。除消息外它还记录模型切换、Compaction、扩展状态等 entry。

下一次请求看到的上下文是从当前分支投影出来的结果，不是全部历史。如果只存消息数组，就无法表达分支、无法同时保留被放弃的尝试，也无法区分“原始 Session 历史”和“下一次请求看到的投影”。相关实现在 `packages/coding-agent/src/core/session-manager.ts`。
:::

::: details 第 5 题 · 实验应用为何不做主线
`apps/p2` 是实验性 Web UI，README 明确标注 prototype，可能被替换；`apps/p4` 目标是“一人一个 Pi 服务”，每个 session 运行在独立 worker 中，基于 Chord 和 Durable，还要求比根仓库更高的 Node 版本。

两者都不稳定，学到的 API 可能明天就变。初学主线应放在 `packages/coding-agent`：它把 `ai` 和 `agent` 组装成产品，包含 CLI、Session、内置工具、扩展、TUI 和 RPC。看懂产品层再回来看 p2/p4 如何复用，成本低得多。
:::

::: details 第 6 题 · 构建顺序为何不可颠倒
因为后构建的包可能导入前面包的产物。`packages/agent` 通过 `StreamFn` 使用 `packages/ai` 的类型与构建结果；根 `build` 的顺序是 telemetry → schema → chord → tui → codemode → mcp → ai → durable → env → agent → coding-agent。

如果先构建 `agent`，`ai` 的 `dist` 还不存在，类型解析会直接失败。遇到“找不到 workspace 包”的构建错误，先检查依赖包是否已构建，或直接运行完整的 `npm run build`；不要手动修改 `node_modules`。
:::

::: details 第 7 题 · toolCallId 的作用

`toolCallId` 是模型请求和工具结果之间的配对键。模型可能在同一条 assistant 消息里发出多个 `toolCall`，每个有不同 ID；宿主执行完后，每个 `toolResult` 必须带回对应的 ID，模型才知道“哪个结果属于哪个请求”。

省略或写错 ID，Provider 会拒绝这条消息（role 顺序或字段不合法），或者模型把结果张冠李戴，给出错误回答。它是工具调用能正确闭环的硬性要求，不是可选装饰。

:::

::: details 第 8 题 · 定位事件监听者

用 `rg -n "tool_execution_end" packages`。事件通常由 `packages/agent` 的循环发出，`packages/coding-agent` 的 UI/RPC/SDK 层监听并渲染；`packages/tui` 只负责把状态画出来，不决定 Agent 逻辑。

定位时问两句：谁 `emit`（发出）、谁 `on`/订阅（监听）。搜到后先读类型定义确认事件字段，再读订阅处的处理函数。这种“发—收”视角，比顺着 `import` 一层层翻要快得多。

:::

## 下一章

[第 2 章 开发环境与第一次运行](02-dev-environment.md) 会把仓库跑起来，并说明哪些命令可以安全执行、哪些测试会调用真实服务。
