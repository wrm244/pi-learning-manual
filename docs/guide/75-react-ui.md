---
title: "第 75 章 React UI 与流式渲染"
description: "本章不追求讲完 React，而是建立阅读和编写 Agent 前端所需的最小模型：组件是输入 props、维护 state、输出界面的函数；effect 负责与外部系统同步，例如 fetch、EventSource 和订阅；…"
---

# 第 75 章 React UI 与流式渲染

## 本章目标

本章不追求讲完 React，而是建立阅读和编写 Agent 前端所需的最小模型：

- 组件是输入 props、维护 state、输出界面的函数。
- effect 负责与外部系统同步，例如 fetch、EventSource 和订阅。
- 一次请求必须有 loading、empty、error 和 success 状态。
- 流式文本不是一次完整响应，而是许多增量事件。
- 卸载页面或切换会话时，必须关闭连接。
- 渲染不可信模型输出时，不能把任意 HTML 当代码执行。

## 前置知识

先读第 15、16、27、28、70、72 章。你需要知道 Promise、`fetch`、SSE、`AbortController` 和 HTTP 状态码。

## 组件、props 与 state

一个函数组件可以写成：

```tsx
type MessageProps = {
  role: "user" | "assistant";
  text: string;
};

function Message({ role, text }: MessageProps) {
  return (
    <article className={`message message-${role}`}>
      <strong>{role}</strong>
      <p>{text}</p>
    </article>
  );
}
```

心智模型：

```mermaid
flowchart LR
    Props["props<br/>外部传入"] --> Render["组件函数 render"]
    State["state<br/>组件持有"] --> Render
    Render --> UI["React 元素"]
    UI --> DOM["浏览器 DOM"]
    Event["用户事件"] --> Set["setState"]
    Set --> State
```

React 不会让组件函数“原地修改 DOM”。你返回描述，React 负责把变化提交到 DOM。不要把 React state 当普通变量随意修改：

```tsx
// 错误：不触发重新渲染，还可能破坏后续更新
messages.push(newMessage);

// 正确：创建新数组
setMessages((current) => [...current, newMessage]);
```

### props 是输入，state 是本地可变状态

- `props` 由父组件传入，子组件不应直接改。
- `state` 由组件拥有，更新用 `setState`。
- 能从 props 或 state 计算出的值，通常不要再存一份重复 state。

例如不要同时维护 `messages` 和 `messageCount`，后者可由 `messages.length` 得到。重复状态容易不同步。

## 页面必须有明确状态

一个请求至少有四种界面状态：

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Loading: 提交/加载
    Loading --> Success: 收到数据
    Loading --> Empty: 请求成功但没有数据
    Loading --> Error: 网络/HTTP/解析失败
    Error --> Loading: Retry
    Success --> Loading: 刷新/切换
    Empty --> Loading: 刷新
```

只写 `const [data, setData] = useState(null)`，然后用 `data ? ... : "loading"`，会把“空结果”和“仍在加载”混在一起，也会把错误显示成空页面。

更好的状态形状：

```tsx
type LoadState<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "empty" }
  | { status: "success"; data: T }
  | { status: "error"; message: string };
```

这是 tagged union。每个分支的 `status` 决定可用字段，渲染时用 `switch`，不必猜字段是否存在。

## 用 useEffect 加载数据

下面的组件在 `runId` 改变时请求一次：

```tsx
import { useEffect, useState } from "react";

type Run = {
  id: string;
  status: "queued" | "running" | "done" | "failed";
};

function RunView({ runId }: { runId: string }) {
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "success"; run: Run }
    | { status: "error"; message: string }
  >({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setState({ status: "loading" });
      try {
        const response = await fetch(`/api/runs/${encodeURIComponent(runId)}`, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const run = (await response.json()) as Run;
        setState({ status: "success", run });
      } catch (error) {
        if (controller.signal.aborted) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : "unknown error",
        });
      }
    }

    void load();
    return () => controller.abort();
  }, [runId]);

  if (state.status === "loading") return <p>Loading...</p>;
  if (state.status === "error") return <p role="alert">{state.message}</p>;
  return <p>Status: {state.run.status}</p>;
}
```

关键点：

- effect 的依赖数组包含 `runId`，切换 run 会重新加载。
- cleanup 调用 `abort()`，旧请求不会在组件卸载后更新 state。
- catch 中先检查 `aborted`，取消不是用户需要看到的错误。
- 请求路径使用 `encodeURIComponent`，避免 ID 中的 `/`、`?` 改变 URL 结构。
- `response.ok` 检查 HTTP 层失败；`json()` 的解析失败由同一个 catch 处理。

### StrictMode 下 effect 可能运行两次

React 开发模式可能故意执行一次 setup、cleanup、再 setup，帮助发现没有清理的副作用。不要用“组件只挂载一次”的假设写代码。正确的 cleanup 比计数绕过更重要。

### 依赖数组不是“想少更新就少写”

如果 effect 使用 `runId`，依赖数组就必须包含它。漏写会捕获旧值，称为 stale closure。修复方法通常是补依赖、把逻辑移到 effect 内，或使用 ref 保存确实需要跨渲染共享的可变对象。

## 流式文本：事件驱动，而不是大 JSON

普通接口可能一次返回：

```json
{"text":"完整回答"}
```

流式接口返回顺序事件：

```text
event: text_delta
data: {"delta":"你"}

event: text_delta
data: {"delta":"好"}

event: agent_settled
data: {}
```

浏览器中的 `EventSource` 适合同源 GET SSE：

```tsx
import { useEffect, useState } from "react";

function StreamView({ runId }: { runId: string }) {
  const [text, setText] = useState("");
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setText("");
    setFinished(false);
    setError(null);

    const source = new EventSource(
      `/api/runs/${encodeURIComponent(runId)}/events`,
    );

    const onDelta = (event: MessageEvent<string>) => {
      const payload = JSON.parse(event.data) as { delta: string };
      setText((current) => current + payload.delta);
    };
    const onSettled = () => {
      setFinished(true);
      source.close();
    };

    source.addEventListener("text_delta", onDelta as EventListener);
    source.addEventListener("agent_settled", onSettled);
    source.onerror = () => {
      if (!finished) setError("event stream disconnected");
    };

    return () => {
      source.removeEventListener("text_delta", onDelta as EventListener);
      source.removeEventListener("agent_settled", onSettled);
      source.close();
    };
  }, [runId]);

  if (error) return <p role="alert">{error}</p>;
  return (
    <div>
      <pre className="assistant-text">{text}</pre>
      {!finished && <p>Agent is working...</p>}
    </div>
  );
}
```

真实 TypeScript 项目中，事件名和 data 形状应来自共享类型，而不是在组件里手写字符串。这里为了短小直接说明了形状。

### EventSource 自动重连，不代表业务已经恢复

`EventSource` 会自动重连，并发送 `Last-Event-ID`。服务端必须：

- 给事件分配稳定的 ID。
- 保留可重放的事件，或从持久化日志重建。
- 对已结束的 run 返回明确结束事件。
- 处理客户端从较旧 ID 重连的情况。

否则浏览器会自动重连，但界面仍停在错误状态，或者重复追加文本。

### POST 流通常使用 fetch

`EventSource` 只发 GET，不能自定义请求体。如果必须用 `POST /api/runs` 创建 run，再用 SSE 流读取事件，常见设计是：

1. `POST /api/runs` 返回 `runId`。
2. UI 打开 `GET /api/runs/:id/events`。
3. 或者使用 `fetch()` 读取 `text/event-stream` 响应体并自己解析。

不要未经检查就把用户消息放进 URL 查询参数；URL 会进日志、历史和代理。

```mermaid
sequenceDiagram
    participant U as 用户
    participant R as React UI
    participant H as HTTP API
    participant S as SSE
    U->>R: 提交 prompt
    R->>H: POST /api/runs
    H-->>R: 202 { runId }
    R->>S: EventSource /api/runs/:id/events
    S-->>R: run_start
    S-->>R: text_delta
    S-->>R: tool_start
    S-->>R: tool_end
    S-->>R: text_delta
    S-->>R: agent_settled
    R-->>U: 完成文本/工具状态
```

## 工具事件怎样显示

Agent 的界面不只是聊天文本。工具调用通常需要独立状态：

```tsx
type ToolItem = {
  callId: string;
  name: string;
  status: "running" | "success" | "error";
  summary?: string;
};

function ToolList({ tools }: { tools: ToolItem[] }) {
  return (
    <ul>
      {tools.map((tool) => (
        <li key={tool.callId}>
          <code>{tool.name}</code> — {tool.status}
          {tool.summary ? `: ${tool.summary}` : ""}
        </li>
      ))}
    </ul>
  );
}
```

`key` 应使用稳定标识，例如 `tool.callId` 或服务端事件 ID。不要用数组下标作为会重排列表的 key，否则 React 可能复用错误的本地状态。

### 流式消息的最终真值

流式事件是增量视图，`message_end` 或最终持久化消息才应是权威结果。设计时避免：

- 网络重连后把同一段文本追加两次。
- 乐观更新和服务端最终消息互相覆盖。
- 工具调用已经开始，但界面丢失了对应 call。

一个实用策略是每个事件都带单调递增 `seq`，前端只接受比当前更大的 `seq`；最终消息到达后，用完整内容替换该消息的流式草稿。

```mermaid
flowchart TB
    E["SSE event<br/>seq + runId"] --> Check{"runId 匹配?"}
    Check -->|否| Ignore["忽略"]
    Check -->|是| Seq{"seq > lastSeq?"}
    Seq -->|否| Ignore
    Seq -->|是| Apply["更新 reducer/state"]
    Apply --> UI["React 重新渲染"]
```

复杂界面可用 `useReducer` 把事件归约为状态；简单页面用几个 `useState` 也可以。关键不是库，而是事件应用必须幂等、有序。

## XSS：模型输出是不可信输入

模型可能输出：

```html
<img src=x onerror="fetch('/steal-cookie')">
```

如果直接使用 `dangerouslySetInnerHTML`，这段字符串就可能变成页面行为。默认应把模型文本作为文本节点渲染：

```tsx
<p>{assistantText}</p>
```

需要 Markdown 时：

- 使用成熟解析器把 Markdown 转成 AST 或受控节点。
- 对生成的 HTML 做严格 sanitize。
- 禁止脚本、事件属性、危险 URL 协议。
- 对链接做协议白名单，并考虑 `rel="noreferrer"`。
- 不要因为“这是模型自己生成的”就信任它。

代码高亮、Mermaid 图、HTML 预览都属于高风险渲染面，需要单独威胁建模。

## p2 与 p4 的定位

- `apps/p2/src/web/` 有 React Web UI，例如 `Chat.tsx`、`Markdown.tsx`、`Mermaid.tsx` 和 `web/activity/`。
- `apps/p2/src/hosts/web/` 包含浏览器入口和宿主接线。
- p2 README 明确标注 **prototype**，API 和数据格式可能随时变化，不能作为稳定框架学习。
- `apps/p4` 是独立的高级架构，前端以 plugin facet 组织；需要先读其完整文档。

学习 React 时，把 p2 当作“真实项目怎么拆分组件”的案例，而不是“照抄就能长期维护”的 API。先掌握本章的请求、状态和清理模型，再读具体组件。

## 可访问性与交互细节

- 错误使用 `role="alert"`，让辅助技术及时感知。
- 流式文本频繁更新时，不要把每一小段都设成抢占式播报；可以节流或只在完成后通知。
- 按钮在请求中应有禁用状态，避免重复提交。
- loading 不能只靠颜色或动画表达。
- 工具错误要显示可操作信息，同时避免泄露凭据和绝对路径。
- 按 Enter 发送、Shift+Enter 换行等行为要让用户可预期。

## 练习

1. 给 `RunView` 增加 Retry 按钮，说明如何避免重复请求。
2. 给 `StreamView` 增加 `seq` 去重，设计 state 形状。
3. 模拟 SSE 断开，然后从 `Last-Event-ID` 重连，避免文本重复。
4. 把工具事件和文本事件分别渲染，并处理未知事件类型。
5. 阅读 `apps/p2/src/web/Chat.tsx`，找出它如何接收流式事件；只描述结构，不把 p2 API 当作稳定接口。
6. 写一个安全的 Markdown 渲染方案，列出你不允许的标签和属性。

### 组件像一台带输入盘的机器

| 概念 | 类比 | 规则 |
|---|---|---|
| props | 别人递给它的材料 | 组件自己不改 props |
| state | 机器内部计数器 | 改了才重渲染 |
| render | 每次按当前输入和状态画界面 | 同一个输入应得到同样的输出 |

页面至少要有四种明确状态：加载中、空、错误、有数据。只写“有数据”分支，断线和空结果就会变成白屏或旧内容。

### 流式界面要把事件当增量，不当全量

`text_delta` 要追加到当前消息，而不是把整段回答替换掉；工具开始/结束事件要能对应到具体消息，否则界面会出现“工具跑完但文本没更新”。

`useEffect` 里创建的 `EventSource`、fetch AbortController 和定时器必须在清理函数里关掉；StrictMode 下 effect 可能运行两次，没有清理就会重复订阅。依赖数组不是“少写就少更新”，漏掉 `runId` 会导致切换会话后仍显示旧数据。

`EventSource` 自动重连只恢复传输，不代表业务状态恢复：重连后仍要按事件 id 去重并补发缺失事件。

## 自测

6. 为什么 StrictMode 下 effect 会执行两次，清理函数为什么重要？

7. 为什么模型输出不能直接交给 `dangerouslySetInnerHTML`？

### 参考答案

::: details 第 6 题 · 开发模式故意暴露副作用

React 在开发模式会挂载、卸载、再挂载组件，以检查 effect 是否可重复执行。若 effect 里订阅 SSE 却没有清理，第二次挂载会留下两个连接。

清理函数关闭 `EventSource`、abort fetch、清定时器，是让组件可重复挂载的必要条件。

:::
::: details 第 7 题 · 模型输出是外部输入

模型可能生成 `<img src=x onerror=...>` 之类的字符串。直接设置 innerHTML 会把它当成页面代码执行，造成 XSS。

默认用文本节点渲染（`<p>{text}</p>`）；确需 Markdown 渲染时，先经过严格的 sanitize 白名单。

:::

## 常见误解

- **“state 更新后会立刻读取到新值。”** 同一次渲染中的变量不会原地变化；使用函数式 setState。
- **“effect 只运行一次。”** 依赖变化、StrictMode 和重新挂载都可能再次运行。
- **“EventSource 重连后会自动补齐业务状态。”** 协议层重连不等于应用层重放正确。
- **“模型文本不是 HTML，所以安全。”** 一旦交给 HTML 渲染路径，它就可能是攻击输入。
- **“每个事件都直接 push 到数组最安全。”** 重连和重复事件会导致重复内容，需要 ID/seq 去重。

## 下一章

[第 76 章 编写 MCP Server](76-mcp-server.md) 会从客户端切换到服务端，手写一个最小 MCP stdio server，理解 JSON-RPC、工具声明和工具调用结果。
