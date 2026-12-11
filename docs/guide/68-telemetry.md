---
title: "第 68 章 Telemetry 显式遥测"
description: "遥测（telemetry）不是“把一切都打印出来”。它要回答有限的问题：哪个操作慢？哪个步骤失败？一次请求由哪些子操作组成？跨进程调用还能不能保持同一 trace？"
---

# 第 68 章 Telemetry 显式遥测

## 本章目标

遥测（telemetry）不是“把一切都打印出来”。它要回答有限的问题：

- 哪个操作慢？
- 哪个步骤失败？
- 一次请求由哪些子操作组成？
- 跨进程调用还能不能保持同一 trace？

本章解释 `@earendil-works/pi-telemetry` 的契约、传播方式、指标模型和隐私边界。

## 前置知识

先读第 16、20、29、43、44、49、61 章。需要理解异步调用、事件、错误、重试和 RPC。

## 为什么要“显式”遥测

很多 tracing 库依赖全局 current span：

```ts
tracer.startActiveSpan("work", () => {
  // 深层代码自动找到当前 span
});
```

这种隐式状态在并发任务里容易出现上下文串线。Pi 选择显式传递：

```ts
await telemetry.startSpan({ name: "request" }, async (span) => {
  await tool.execute(args, { telemetry: span });
});
```

下层代码必须通过参数拿到 `span`，才能建立父子关系。好处是：

- 父子关系可追踪。
- 不依赖全局变量。
- 测试可以注入 no-op 或内存 adapter。
- 跨进程时只传 carrier，不传对象。

代价是 API 参数变多，调用者必须主动传播。

### 遥测像给每次请求装行车记录仪

| 概念 | 类比 | 作用 |
|---|---|---|
| Trace | 一趟完整行程 | 一次请求从入口到结束 |
| Span | 行程中的一段 | 模型请求、工具调用等子操作 |
| Metric | 仪表盘读数 | 计数、耗时分布等聚合值 |

Pi 不依赖“全局 current span”，而是显式传递 telemetry context。这样并发请求不会互相串线，跨进程调用也能通过 inject/extract 延续同一个 trace。

## 核心概念

```mermaid
flowchart TD
    Root["root span<br/>request"] --> ChildA["child span<br/>model call"]
    Root --> ChildB["child span<br/>tool execute"]
    ChildB --> ChildC["child span<br/>file read"]
    Root --> Event["event: retry.scheduled"]
    ChildB --> Attr["attributes:<br/>tool.name=read"]
    ChildB --> Status["status: ok / error"]
    Root --> Metric["metric:<br/>latency histogram"]
```

| 概念 | 含义 |
|---|---|
| Span | 一个有开始和结束的操作记录 |
| Parent / child | 操作之间的包含关系 |
| Attribute | 附加在 span 上、表示事实的键值 |
| Event | span 期间发生的瞬时事件 |
| Status | 操作成功或失败 |
| Metric | 计数、增减计数或直方图 |
| Carrier | 跨网络传输 trace 身份的字符串 map |
| Link | 关联另一条 trace，但不改变父子关系 |

Span 是诊断数据，不是业务状态。不要依赖 span 恢复用户数据或任务进度。

## `startSpan` 的生命周期

```ts
import {
  NOOP_TELEMETRY_CONTEXT,
  type TelemetryContext,
} from "@earendil-works/pi-telemetry";

async function loadAccount(
  accountId: string,
  telemetry: TelemetryContext = NOOP_TELEMETRY_CONTEXT,
) {
  return telemetry.startSpan(
    {
      name: "example.account.load",
      attributes: { "example.account.id": accountId },
    },
    async (span) => {
      const account = await readAccount(accountId);
      span.setAttributes({ "example.account.found": account !== undefined });
      return account;
    },
  );
}
```

`startSpan()` 会：

1. 创建子 span。
2. 同步调用回调一次。
3. 等待返回的 Promise settle。
4. 正常返回时标记 `ok`。
5. 抛错或 reject 时标记 error。
6. 结束 span。

没有公开的 `end()`。这是故意的：手工配对 `start/end` 很容易在异常路径遗漏。

```mermaid
stateDiagram-v2
    [*] --> Started: startSpan()
    Started --> Running: 调用 callback
    Running --> Ok: 正常返回
    Running --> Error: throw / reject
    Ok --> Settled: 自动结束
    Error --> Settled: 自动结束
    Settled --> [*]
```

如果业务失败通过正常返回值表达，需要显式设置错误状态：

```ts
const result = await save();
if (!result.ok) {
  span.setStatus({
    status: "error",
    error: { name: "SaveError", message: result.reason },
  });
}
```

重复 `setStatus()` 时最后一次生效。settle 之后的记录调用会被忽略。

## No-op 上下文

遥测应当是可选依赖。默认可以传：

```ts
NOOP_TELEMETRY_CONTEXT
```

它会：

- 同步调用 callback。
- 保留返回值和异步 rejection。
- 不记录名称、属性、事件或状态。
- 返回共享的 inert span。
- 暴露 `NOOP_TELEMETRY_METRICS` 和 `NOOP_TELEMETRY_PROPAGATION`。

这样业务代码不需要到处写 `if (telemetryEnabled)`。

## 内存 adapter

测试和本地诊断可用：

```ts
import { InMemoryTelemetryContext } from "@earendil-works/pi-telemetry";

const telemetry = new InMemoryTelemetryContext();

await telemetry.startSpan(
  { name: "example.operation", attributes: { input: "demo" } },
  async (span) => {
    span.addEvent("example.started");
    span.setAttributes({ output_count: 3 });
  },
);

console.log(telemetry.getSpans());
```

`getSpans()` 返回：

- span 开始顺序。
- 确定性的本地 ID。
- parent ID 与 context snapshot。
- links、attributes、events、status。
- 是否已 settle。

它不依赖 exporter，存储无上限，适合测试和小范围调试，不适合生产长期收集。

## 跨进程传播

网络层不能传 `TelemetryContext` 对象。它只传 carrier：

```ts
const caller = new InMemoryTelemetryContext();
const provider = new InMemoryTelemetryContext();

await caller.startSpan({ name: "rpc.client" }, async (span) => {
  const wire = JSON.stringify(caller.inject(span));

  await provider.extract(JSON.parse(wire)).startSpan(
    { name: "rpc.server" },
    (serverSpan) => handleRequest(serverSpan),
  );
});
```

```mermaid
sequenceDiagram
    participant Client
    participant Carrier as HTTP/JSON carrier
    participant Server

    Client->>Client: startSpan("rpc.client")
    Client->>Client: inject(span) -> carrier
    Client->>Carrier: 发送 carrier
    Carrier->>Server: 收到 carrier
    Server->>Server: extract(carrier) -> remote parent
    Server->>Server: startSpan("rpc.server")
    Server-->>Client: response
```

carrier 是 `Record<string, string>`。W3C `traceparent`/`tracestate` 可以放进去，但本包不强制格式。没有 carrier、未知 carrier 或 no-op adapter 时，接收端从自己的 root 开始。

传播的是诊断 metadata，不是授权凭证。不能因为请求带了某个 trace ID 就授予权限。

## Span link

有时两段工作相关，但不应形成父子关系。例如一次 activation 由另一个 trace 触发：

```ts
await telemetry.startSpan(
  {
    name: "activation",
    links: [{ context: firstGetter, attributes: { reason: "trigger" } }],
  },
  async (activation) => {
    laterGetter.addLink({ context: activation });
    await activate();
  },
);
```

link 与 parent 的区别：

- parent 决定 trace 树。
- link 记录关联，不改变树。
- settled target 仍可被 link 和 inject。
- settled source 忽略新的 `addLink()`。

## Metrics

支持三种 instrument：

```mermaid
flowchart LR
    C["counter<br/>只增"] --> M["TelemetryMetrics"]
    U["upDownCounter<br/>可增可减"] --> M
    H["histogram<br/>记录分布"] --> M
    M --> B["backend adapter"]
```

示例：

```ts
const bytes = telemetry.counter("network.bytes", {
  description: "Encoded WebSocket bytes",
  unit: "By",
});
bytes.add(encodedSize, { direction: "out" });

const active = telemetry.upDownCounter("calls.active");
active.add(1);
active.add(-1);

const duration = telemetry.histogram("call.duration", {
  unit: "ms",
  boundaries: [1, 10, 100, 1000],
});
duration.record(elapsedMs, { method: "read" }, currentSpan);
```

使用规则：

- counter 增量非负。
- up-down counter 表示当前活跃数量。
- histogram 记录耗时、大小等分布。
- 只记录业务代码已经有的值，不要为了遥测额外序列化数据。
- 测量值应为有限数。

`InMemoryTelemetryContext.getMetrics()` 返回测量日志，不是已聚合的 counter 或 bucket。生产 adapter 负责聚合和导出。

## 低基数属性

这是遥测最容易出错的地方。

低基数（low cardinality）表示属性值的可能集合很小且受控，例如：

```text
direction = in | out
method = read | write
provider = openai | anthropic
```

高基数例子：

```text
request_id = 9f8a...
user_id = 123456
path = /Users/alice/project/src/...
prompt = "请帮我..."
```

把高基数值当 label 会导致：

- 指标序列爆炸。
- 后端存储和查询成本暴涨。
- 隐私泄露。

Pi 的默认策略是不收集 prompt、工具参数、文件内容等敏感业务数据。需要记录时，应使用有限枚举或预聚合计数。

## 适配器边界

```mermaid
flowchart TB
    Business["业务代码"] --> Contract["TelemetryContext / Span / Metrics"]
    Contract --> Noop["NOOP adapter"]
    Contract --> Memory["InMemory adapter"]
    Contract --> OTel["OpenTelemetry adapter"]
    Contract --> Sentry["Sentry / logs adapter"]
    Noop --> Blackhole["丢弃"]
    Memory --> Store["进程内记录"]
    OTel --> Backend["外部后端"]
    Sentry --> Backend
```

包本身不包含 exporter，不依赖后端，不维护全局 current span。应用负责：

- 创建 adapter。
- 把 context 传给 Agent、工具和 RPC。
- 配置 sampling、flush、retention。
- 执行数据脱敏政策。

## 存储与查询

`TelemetryStore` 把记录和查询分开。内存与 SQLite 实现都支持：

- `findTraces(query?)`
- `getTrace(traceId)`
- `findMetrics({ name, ... })`

查询只返回已 settle 的 span。trace ID 是 root 的全局唯一 span ID，会随 parent identity 传播。

需要注意：

- 本地存储可能没有远端 parent。
- 子 span 可能先于 parent settle。
- 分页不是跨请求快照。
- 时间和 retention 变化会影响结果。
- 不同机器的 wall clock 可能有偏差，树关系应以 parent ID 为准。

渲染可用子路径：

```ts
import { renderTrace } from "@earendil-works/pi-telemetry/render";
```

把渲染放在独立入口，避免所有应用都加载它。

### 失败隔离与低基数属性

遥测失败不能影响业务控制流：`NOOP_TELEMETRY_CONTEXT` 让代码在没有适配器时照常运行，适配器抛错也应被吞掉或上报到 stderr，而不是中断 Agent。

metric label 要保持低基数：user ID、请求 ID 这类高基数值会产生海量时间序列，拖垮存储与查询。应该把它们放到 span 属性或日志里，而不是 label。

link 与 parent 不同：parent 表示调用层级（谁触发谁），link 表示“有关联但不属于同一条时间线”，例如跨会话的因果引用。

## 失败隔离

遥测 adapter 不应改变业务结果。契约要求：

- callback 同步调用恰好一次。
- 同步 throw 应变成 rejected Promise，且值相同。
- 正常返回值原样返回。
- 异步 rejection 原样返回。
- 记录方法同步。
- settle 后记录被忽略。

“adapter 不验证 typed input”意味着调用者要遵守类型。不要把刚解析出来的未知 JSON 直接塞进 attribute，先做业务层校验。

## 常见误解

### 误解 1：遥测越详细越好

不是。数据越多，成本、泄露面和噪声越大。只记录能支持决策的信息。

### 误解 2：trace ID 可以用来认证

不能。它只是诊断关联 ID，可被伪造和复制。

### 误解 3：span 结束就代表业务完成

不一定。业务可能返回一个“部分成功”的结果。需要明确设置 status。

### 误解 4：所有值都能当 metric label

不能。高基数 label 会让监控系统崩溃，也可能泄露用户数据。

### 误解 5：InMemory adapter 适合生产

不适合。它无界存储，只适合测试和本地调试。

## 自测

1. 为什么 Pi 不依赖全局 current span？
2. `startSpan()` 如何决定 status？
3. inject 和 extract 分别做什么？
4. link 和 parent 有什么区别？
5. counter、up-down counter 和 histogram 各适合什么？
6. 为什么 user ID 不应作为 metric label？
7. `NOOP_TELEMETRY_CONTEXT` 为什么不会改变业务控制流？

8. 为什么 span link 不能替代 parent？
9. 为什么关闭遥测时还要保留 no-op context？

### 参考答案

::: details 第 1 题 · 显式传递 span 的代价
全局 current span 是隐式状态，并发任务交错时容易把 A 请求的子操作挂到 B 的 trace 上，也就是上下文串线。Pi 改为把 `span` 作为参数显式传给下层，例如 `tool.execute(args, { telemetry: span })`。

好处是父子关系可追踪、不依赖全局变量、测试可以注入 no-op 或 `InMemoryTelemetryContext`，跨进程时也只传 carrier 而不是对象。代价是 API 参数变多，每个调用者都必须主动传播；漏传就会断链，所以这条约定要靠代码审查和类型检查维持。
:::

::: details 第 2 题 · startSpan 的状态判定
`startSpan()` 创建子 span 后同步调用回调一次，再等待返回的 Promise settle：正常返回标记 `ok`，抛错或 reject 标记 error，然后自动结束 span。它没有公开的 `end()`，避免异常路径漏掉收尾。

如果业务失败是用正常返回值表达的（例如 `{ ok: false }`），自动判定仍是 `ok`，这时要显式 `span.setStatus({ status: "error", error: { name, message } })`。重复 `setStatus()` 以最后一次为准，settle 之后的记录调用会被忽略。
:::

::: details 第 3 题 · inject 与 extract 分工
`inject(span)` 在客户端把当前 span 的身份编码成 carrier（`Record<string, string>`），随 HTTP/JSON 发给下游；`extract(carrier)` 在服务端把 carrier 还原成远端 parent，再 `startSpan()` 就能接上同一条 trace。

carrier 只是诊断 metadata，不是授权凭证；W3C 的 `traceparent`/`tracestate` 可以放进去，但本包不强制格式。没有 carrier、carrier 未知或使用 no-op adapter 时，接收端从自己的 root 开始，而不是报错。
:::

::: details 第 4 题 · link 与 parent 的区别
parent 决定 trace 树：子 span 的 trace ID 和父子路径由它决定。link 只记录“这段工作与另一条 trace 相关”，不改变树结构，典型场景是一次 activation 由另一个 trace 触发。

因此被 link 的 target 即使已经 settle，仍可被 link 和 inject；而已经 settle 的 source 会忽略新的 `addLink()`。需要因果树时用 parent，需要弱关联、避免把两条独立链路合成一条时用 link。
:::

::: details 第 5 题 · 三种 instrument 的用途
- `counter`：只增，适合累计请求数、发送字节数等单调量，增量必须非负。
- `upDownCounter`：可增可减，表示“当前活跃数量”，如正在执行的调用数，进入 `+1`、结束 `-1`。
- `histogram`：记录分布，适合耗时、大小，需要给 `boundaries` 划分桶。

只记录业务代码已经有的值，不要为遥测额外序列化数据；测量值应是有限数。`InMemoryTelemetryContext.getMetrics()` 返回的是测量日志，不是已聚合的 counter 或 bucket，聚合由生产 adapter 负责。
:::

::: details 第 6 题 · 高基数 label 的风险
user ID 的取值集合几乎无限，把它当 metric label 会让每个用户生成一条独立时间序列，造成指标序列爆炸，后端存储和查询成本随之暴涨，还会把可识别信息带进监控系统，形成隐私泄露。

低基数 label 应是受控枚举，例如 `direction=in|out`、`method=read|write`、`provider=openai|anthropic`。需要按用户统计时，用预聚合计数或受限维度的业务表，不要把原始 ID、路径、prompt 放进 label。
:::

::: details 第 7 题 · no-op 上下文的语义
`NOOP_TELEMETRY_CONTEXT` 会同步调用 callback、原样保留返回值和异步 rejection，只是不记录名称、属性、事件或状态，并返回共享的 inert span；它还暴露 `NOOP_TELEMETRY_METRICS` 与 `NOOP_TELEMETRY_PROPAGATION`。

因此业务代码不需要到处写 `if (telemetryEnabled)`，控制流和异常路径与真实 adapter 一致。这也是 adapter 契约的要求：遥测失败或未启用都不能改变业务结果，callback 恰好调用一次，同步 throw 应变成 rejected Promise。
:::


::: details 第 8 题 · 一个表层级，一个表关联

parent 决定 trace 树结构与时间包含关系，父子 span 通常构成一次调用的嵌套；link 只是把两个独立 trace 关联起来，不形成包含关系。

把跨会话引用写成 parent，会让 trace 树失真，排查时误以为某个操作属于另一趟请求。

:::

::: details 第 9 题 · 让业务代码不必写 if

如果关闭遥测就没有 context，业务代码到处都要判断“有没有适配器”，反而污染控制流。no-op context 提供相同 API，调用照常发生但没有副作用。

这也是 Pi 能把遥测当“可插拔观测层”的原因：开启、关闭、切换 adapter 都不改业务代码。

:::


## 练习

1. 为“模型请求”和“工具执行”设计一个 parent/child span 树。
2. 写一个 HTTP client/server 示例，传播 carrier 并验证 parent ID。
3. 选择三个低基数属性描述工具调用，说明为什么它们不是高基数。
4. 用 `InMemoryTelemetryContext` 记录一个会 reject 的 callback，检查 status。
5. 阅读 `packages/telemetry/src/index.ts`，列出所有公开导出并分类为 context、metrics、schema 或 render。

## 下一章

下一部分进入 Node 全栈。第 70 章会从 `node:http` 开始，完整拆解一个请求从 socket 到 JSON 响应、再到优雅退出的生命周期。
