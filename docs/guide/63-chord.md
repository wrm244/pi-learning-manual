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

## 练习

画一个包含浏览器、server 和两个 worker 的图，标出：

- 哪个 host 运行哪个 facet。
- 哪些调用走 link。
- 哪个对象拥有 document。
- reload 时哪些 host 依次替换。

## 下一章

第 64 章看 p4 如何把 Chord 和 Durable 组织成“一人一个 Pi 服务”。
