---
title: "第 63 章 Chord 多进程对象运行时"
description: "Chord 解决的问题不是“如何写一个函数”，而是：一个对象如何同时存在于服务器、Worker 和浏览器标签中；调用方如何只拿到 reference，而不直接持有对象；每次调用如何携带 principal，并据此决定谁能做什么；…"
---

# 第 63 章 Chord 多进程对象运行时

## 本章目标

Chord 解决的问题不是“如何写一个函数”，而是：

- 一个对象如何同时存在于服务器、Worker 和浏览器标签中。
- 调用方如何只拿到 reference，而不直接持有对象。
- 每次调用如何携带 principal，并据此决定谁能做什么。
- 插件代码热重载时，对象数据、连接和正在进行的工作如何尽量保留。

本章只讲架构和概念，不要求你马上写复杂插件。Chord 是 p4、Durable 和 p2 的底层基础设施，读懂它能解释很多上层设计。

## 前置知识

先读第 18、20、26、30、33、34 章。重点理解对象、类、进程、模块边界和 trust。

## 它要解决什么问题

普通 Node.js 进程里，一个对象就是内存地址：

```ts
const counter = new Counter();
```

如果这个对象要在另一个进程或浏览器里被使用，调用方不能拿到内存地址。跨进程调用还需要：

- 找到对象所在的 host。
- 序列化参数和结果。
- 处理连接、取消、断线和重连。
- 检查调用者身份和权限。
- 插件升级后，旧引用还能不能继续用。

Chord 把这些能力抽象成跨进程的 object runtime。

## 总体结构

```mermaid
flowchart TB
    Browser["浏览器页面"]
    Server["server host"]
    WorkerA["worker host A"]
    WorkerB["worker host B"]

    subgraph Chord["Chord 运行时"]
        Link["link / route"]
        Ref["reference"]
        Contract["contract / object type"]
        Facet["facet"]
        Registry["registry"]
        Store["store / documents / tables"]
    end

    Browser <-->|"WebSocket / web link"| Link
    Server <-->|"IPC"| WorkerA
    Server <-->|"IPC"| WorkerB
    Link --> Ref
    Ref --> Contract
    Facet --> Contract
    Facet --> Registry
    Contract --> Store
```

Host 是对象实际运行的位置。Link 负责两个 host 之间的通信。对象按 contract 定位，调用方通过 reference 访问它。

## Contract：对象类型

Contract 是一个运行时值，描述：

- 名字。
- 用来选择实例的 params。
- 所在 host。
- 成员：state 和 methods。
- version。

Contract 用 `@earendil-works/pi-schema` 的 builder 写成 JSON Schema。示例：

```ts
const Greeter = local("example.greeter", {
  version: 1,
  params: { language: str() },
  members: {
    language: str(),
    greet: method(obj({ name: str() }), str()),
  },
});
```

`local(...)` 表示同一 host 内的对象类型。`remote(...)` 表示可跨 host 访问的类型。具体导入路径和 host 规则以 `packages/chord/README.md`、`packages/chord/docs/design.md` 为准。

Contract 不是“随便约定一个字符串”。它同时服务于：

- 参数校验。
- 类型推断。
- 跨进程协议。
- 版本兼容检查。
- 权限和 admission。

### Chord 给对象发身份证，而不是交出钥匙

| 概念 | 类比 | 含义 |
|---|---|---|
| Contract | 对象类型的设计图 | 描述有哪些方法/字段，不绑定具体进程 |
| Host | 对象实际居住的机器 | server、worker、浏览器标签等 |
| Facet | 某个 host 上“这个对象怎么用”的声明 | 把 Contract 绑定到 host |
| Reference | 身份证号 | 调用方持有它，而不是对象本体 |
| Principal | 谁在调用 | 与 type、params 一起决定能否定位到实例 |

调用方拿到 reference 后，每次调用都要带 principal。系统据此找到对应 host 上的实例，并检查这次调用是否被允许。

## Facet：某个 host 上的声明

Facet 是一个插件针对某个 host 的声明，包含：

- 它提供哪些 contract。
- 它向哪些 registry 贡献内容。
- 对应 factory。

Factory 只声明如何创建对象，真正激活由 Chord 完成：

```ts
const facet = defineFacet((host) => {
  host.serve(Greeter, ({ language }) => ({
    language: constant(language),
    greet: async ({ name }) =>
      language === "de" ? `Hallo ${name}` : `Hello ${name}`,
  }));
});
```

同一个插件可以在不同 host 提供不同 facet：

```mermaid
flowchart LR
    Plugin["一个插件仓库"] --> ServerFacet["server facet"]
    Plugin --> WorkerFacet["worker facet"]
    Plugin --> WebFacet["web facet"]
    ServerFacet --> SHost["server host"]
    WorkerFacet --> WHost["worker host"]
    WebFacet --> BHost["browser host"]
```

这解释了 p4 为什么把插件拆成 `server.ts`、`worker.ts`、`web.tsx`：它们运行在不同信任和执行环境。

## Reference：调用方拿到什么

调用方通过 `host.get(...)` 得到 reference：

```ts
const german = await host.get(Greeter, { language: "de" }, context);
console.log(german.language.value);
console.log(await german.greet({ name: "Mario" }, context));
german.release();
```

Reference 的特点：

- `get` 完成后是 live 的，可读取 state、调用 method。
- 本地和跨 link 的使用方式一致。
- Reference 让对象保持存活。
- 最后一个 reference release 后，对象可能结束。

```mermaid
sequenceDiagram
    participant Caller
    participant Ref as Reference
    participant Host
    participant Obj as Object
    Caller->>Host: get(contract, params, context)
    Host->>Obj: 激活或复用实例
    Host-->>Caller: reference
    Caller->>Ref: method(params, context)
    Ref->>Host: route + serialize
    Host->>Obj: 调用 method
    Obj-->>Host: result
    Host-->>Ref: result
    Ref-->>Caller: result
    Caller->>Ref: release()
```

调用方永远不要假设 reference 是对象本体。它可能指向本进程对象、另一个 Worker 或远端浏览器。

## Params 与 principal

对象身份由三部分决定：

```text
(type, params, principal key)
```

Params 选择实例，例如语言 `"de"` 或 `"en"`。Principal 表示调用者是谁，来自 link 或应用层。对象按 principal key 分开保存，避免一个用户看到另一个用户的数据。

`local` 类型不按 principal 分实例，因为它只在一个 host 内使用。是否按 principal 分开，是 contract 设计的一部分，不是调用时随意决定。

```mermaid
flowchart TD
    Req["调用"] --> Type["type"]
    Req --> Params["params"]
    Req --> Principal["principal"]
    Type --> Key["对象定位键"]
    Params --> Key
    Principal --> Key
    Key --> Obj["对象实例"]
```

## Document、derive、job

Chord 不止有方法调用：

- **Document**：对象拥有的命名 JSON 值，在事务中写入，持久化在 store。
- **Derive**：从 watchable 计算出的值。
- **Job**：在发起调用结束后仍继续运行的 owned work。
- **Registry**：插件贡献的共享注册表。
- **Table / query / list**：结构化数据和实时列表。

这使 Chord 能承载应用状态，而不只是 RPC。

## 热重载

开发时修改插件代码，不希望每次重启整个服务。Chord 的 reload 按 host 逐个替换插件代码。

```mermaid
sequenceDiagram
    participant Dev as 开发者
    participant P as Plugin loader
    participant H as Host
    participant Old as 旧对象
    participant New as 新对象
    Dev->>P: 修改 facet 文件
    P->>P: 构建插件
    P->>H: 开始 rollout
    H->>Old: 让新调用等待或切换
    H->>New: 用保留的数据/连接激活
    New-->>H: ready
    H-->>P: host 完成
    P->>H: 继续下一个 host
```

目标不是“所有代码瞬间替换”，而是：

- Host 继续运行。
- 能保留的数据和连接尽量保留。
- 正在进行的调用尽量在旧代码上完成。
- 新调用进入新代码。
- 失败时保留旧代码，避免把服务变成半坏状态。

## 加载顺序与失败处理

一个插件加载失败时，错误应被报告给宿主，而不是让整个进程静默继续。Host 需要区分：

- 构建失败。
- 依赖安装失败。
- facet 求值失败。
- contract 版本不兼容。
- 运行中的方法抛出业务错误。

这对应第 34 章的边界校验思想：插件代码是可信边界内的代码，但仍然是可能出错的输入。

### Chord 与 Durable 分工不同

Chord 解决“**对象在哪里、谁能调用它**”：跨进程的对象定位、facet 声明、principal 权限、热重载。

Durable 解决“**调用做到哪一步、崩了怎么继续**”：持久化阶段、检查点与幂等。

热重载不能直接丢掉旧对象内存：进行中的任务可能还引用旧实例或其状态，粗暴替换会中断调用。`local` 类型不按 principal 分实例，因为它代表进程内的共享对象，而不是某个用户的私有状态。

## Chord 与 Durable 的关系

```mermaid
flowchart LR
    AI["pi-ai<br/>模型访问"]
    Durable["Durable<br/>持久任务与对话"]
    Chord["Chord<br/>host / 对象 / 存储"]
    P4["p4<br/>多用户 Agent 应用"]

    Durable --> AI
    Durable --> Chord
    P4 --> Durable
    P4 --> Chord
```

Durable 使用 Chord 的 document、store、context 和跨进程能力。p4 再在二者之上构建“每人一个 Pi server、每 session 一个 worker”的产品结构。

## 常见误解

- **“Chord 是前端框架。”** 不是。它有 Web 和 React 入口，但核心是跨进程对象运行时。
- **“有了 reference 就等于有全部权限。”** 每次调用仍经过 principal、contract 和 admission。
- **“热重载等于代码永远无缝替换。”** 数据结构、版本和运行中工作都有限制；失败时要回退。
- **“对象可以随意跨进程共享内存。”** 跨进程传递的是序列化值、引用和协议消息，不是 JS 对象指针。
- **“Chord 的 API 都适合初学者直接使用。”** 这是底层基础设施，先理解对象边界，再看 p4 的插件封装。

## 源码阅读路线

1. `packages/chord/README.md`：入口、概念和 quick start。
2. `packages/chord/docs/design.md`：hosts、links、principals、object types、references、documents、reload。
3. `packages/chord/docs/plugin-authoring.md`：插件布局、facet、表格、查询、admission。
4. 源码中搜索 `createHost`、`defineFacet`、`host.get`、`defineDocument`、`defineJob`。
5. 看 `packages/chord/test/examples/` 的可运行例子，从对象和 reference 开始。

## 自测

1. Contract、facet、host、reference 分别是什么？
2. 为什么对象定位需要 principal，而不是只用 type 和 params？
3. 热重载时为什么不能简单地把旧对象内存全部丢掉？
4. `local` 类型为什么不按 principal 分实例？
5. Chord 和 Durable 的职责边界是什么？

6. 为什么调用方只拿 reference，而不是直接持有对象？
7. 热重载为什么不能把旧对象内存全部丢掉？

### 参考答案

::: details 第 1 题 · 四个概念的分工
**Contract** 是运行时对象类型：名字、选择实例的 params、所在 host、state 与 method 成员、version，用 `@earendil-works/pi-schema` 写成 JSON Schema，同时用于参数校验、类型推断、跨进程协议、版本兼容和 admission。

**Facet** 是一个插件针对某个 host 的声明：它提供哪些 contract、向哪些 registry 贡献内容、对应哪个 factory。**Host** 是对象实际运行的进程，持有 link、registry 和 store。**Reference** 是 `host.get()` 返回给调用方的句柄，是 live 的代理而不是对象本体，调用经路由序列化，持有它会让对象保持存活。
:::

::: details 第 2 题 · 为什么需要 principal
Chord 的对象定位键是 `(type, params, principal key)`。如果只有 type 和 params，两个用户请求同一组参数（比如同一个 `language: "de"`）会落到同一个实例，A 就能读到 B 的状态。

principal 表示调用者是谁，来自 link 或应用层；对象按 principal key 分开保存，admission 再据此判断谁能调用哪个 member。是否按 principal 分实例是 contract 设计的一部分，不是调用时的可选项。
:::

::: details 第 3 题 · 热重载为什么不能丢内存
对象不是纯函数：它可能拥有 document、表格行、打开的连接和正在进行的调用。直接丢掉旧对象内存会丢数据、断连接，并让在飞调用失败。

Chord 的 reload 按 host 逐个替换：新调用进入新代码，在飞调用尽量在旧代码上完成，能保留的数据和连接尽量保留，失败时回退保留旧代码。目标是 host 持续运行，而不是“所有代码瞬间替换”。
:::

::: details 第 4 题 · local 类型为什么不按 principal 分
`local(...)` 表示只在一个 host 内使用的对象类型，不存在跨 principal 的进程边界；在这个范围内，隔离由调用它的上层逻辑负责，而不是由 Chord 再拆一份实例。

如果强行按 principal 拆分，同一 host 内会多出大量只为单人服务的对象，浪费内存和激活成本。反过来说，`remote(...)` 这类可跨 host 的类型才需要把 principal 纳入定位键。
:::

::: details 第 5 题 · Chord 与 Durable 的边界
Chord 是跨进程**对象运行时**：host、link、contract、facet、reference、registry、document/store，以及按 host 的插件热重载。它回答“对象在哪、谁能调、参数和结果怎么过网”。

Durable 是**持久执行**框架：Conversation/Entry、Document、Task checkpoint、Submission、`resume()`、`sleepUntil`、Signal。它回答“崩溃后从哪继续、重试怎么不重复执行”。Durable 用 Chord 的 document、store、context 和跨进程能力；p4 再搭在两者之上。
:::


::: details 第 6 题 · 对象可能住在别的进程里

服务器、Worker、浏览器标签是不同的执行环境，跨进程无法传递真实对象引用。reference 是可序列化的定位信息（类型、参数、principal）。

这同时带来安全收益：调用方只能通过受控通道发消息，不能直接改对象内部状态。

:::

::: details 第 7 题 · 进行中的调用还指向旧实例

热重载换的是代码与对象声明，但已经发起的调用可能持有旧实例、未完成的任务和临时状态。全部丢掉等于中断这些工作。

稳妥做法是让新代码准备好后再切换（类似 p4 的 Apply），旧实例继续服务现有调用，直到它们自然结束。

:::


## 练习

画一个包含浏览器、server 和两个 worker 的图，标出：

- 哪个 host 运行哪个 facet。
- 哪些调用走 link。
- 哪个对象拥有 document。
- reload 时哪些 host 依次替换。

## 下一章

第 64 章看 p4 如何把 Chord 和 Durable 组织成“一人一个 Pi 服务”。
