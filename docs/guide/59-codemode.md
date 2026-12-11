# 第 59 章 Codemode 代码模式

## 本章目标

普通 Tool Calling 中，模型每调用一个工具，就要把结果放回上下文，再请求模型决定下一步。工具多、结果大时，这会产生大量 token 往返。Codemode 换了一种方式：让模型写 JavaScript，在隔离沙箱中调用工具、过滤输出并汇总结果，只把最终输出交回模型。

本章要掌握：

- Codemode 解决什么问题，不解决什么问题。
- 脚本的输入、执行和输出契约。
- QuickJS 沙箱的边界。
- `tools`、`api`、`store`、`models` 等全局对象。
- worker、超时、内存和输出限制。
- 为什么“代码执行”不等于“安全执行任意系统命令”。

## 前置知识

建议先读第 11、12、15、16、17、41、44 章。你需要能看懂对象、数组、async 函数和 Promise。

## 关键术语

| 术语 | 含义 |
|---|---|
| Code Mode | 模型生成代码，在沙箱中组合工具调用 |
| QuickJS | Pi 用来执行脚本的嵌入式 JavaScript 引擎 |
| host bridge | 沙箱内脚本调用外部工具的受控接口 |
| 全局对象 | 注入到脚本环境的 `tools`、`api`、`store` 等名字 |
| worker | 执行 Codemode 任务的并发槽位 |
| 输出预算 | 脚本最终结果允许回传给模型的大小上限 |

## 核心思路

传统工具调用：

```mermaid
sequenceDiagram
    participant M as Model
    participant A as Agent
    participant T as Tools
    M->>A: tool call 1
    A->>T: execute 1
    T-->>A: large result 1
    A-->>M: result 1
    M->>A: tool call 2
    A->>T: execute 2
    T-->>A: large result 2
    A-->>M: result 2
    M->>A: final text
```

Codemode：

```mermaid
sequenceDiagram
    participant M as Model
    participant C as Codemode
    participant Q as QuickJS
    participant T as Tools
    M->>C: JavaScript 源码
    C->>Q: 在沙箱中执行
    Q->>T: tools.read(...)
    T-->>Q: 原始结果
    Q->>T: tools.grep(...)
    T-->>Q: 原始结果
    Q-->>C: 过滤、排序、聚合后的输出
    C-->>M: 只返回脚本输出
```

关键收益不是“模型会写代码”，而是模型可以在一次工具调用内组合多次操作，避免每一步的中间结果都进入上下文。

## 源码位置

```text
packages/codemode/src/
packages/codemode/README.md
packages/coding-agent/docs/codemode.md
```

Pi 使用 QuickJS 执行脚本。QuickJS 是一个嵌入式的 JavaScript 引擎，和 Node.js 不是同一个运行时。

## 脚本契约

工具输入是原始 JavaScript 源码，不是 JSON，也不是 Markdown fence：

```js
const files = await tools.read({ path: "package.json" });
return files;
```

脚本会作为 async 函数体执行，因此支持顶层 `await` 和 `return`：

```js
const pkg = JSON.parse(await tools.read({ path: "package.json" }));
return {
  name: pkg.name,
  scripts: Object.keys(pkg.scripts ?? {}),
};
```

第一行可以放选项，必须紧贴第一行：

```js
// @options: {"max_output_tokens": 2000, "timeout_ms": 60000}
return "hello";
```

如果选项行出现在其他位置，脚本会在执行前失败。`max_output_tokens` 控制结果长度，`timeout_ms` 是整个脚本的硬截止时间，包含等待空闲 worker 的时间。

## 沙箱里有什么

默认没有：

- `require`、`import`、Node API。
- 文件系统。
- 网络。
- `setTimeout`、`setInterval`。
- 直接启动子进程。

只有：

- 标准 JavaScript 语言能力。
- `tools`。
- `ALL_TOOLS`。
- `text()`、`image()`、`console`。
- `store()`、`load()`。
- `api()`、`searchTools()`、`describeTool()`、`describeNamespace()`。
- `models`。

因此沙箱里的代码可以通过工具间接读文件或访问网络，但不能自己绕过工具权限去打开套接字或执行命令。真正的边界由工具执行层和宿主环境决定。

## 调用工具

工具的 JavaScript 标识符由逻辑名称转换而来，非法字符变成 `_`。例如：

```js
const text = await tools.read({ path: "README.md" });
const matches = await tools.grep({ pattern: "Agent", path: "packages" });
```

每次调用接收一个参数对象，和普通 tool call 的 arguments 相同。成功时返回值取决于工具：

- 有 `outputSchema` 的工具返回结构化值。
- `read` 读取文本文件时返回文本；读取图片时返回 image block。
- `edit`、`write` 通常返回文本结果。
- MCP 工具返回 `CallToolResult`，可能含 `isError` 和 `structuredContent`。

失败、被权限拦截或参数无效时，调用会 reject 一个 `Error`。要同时执行多个可能失败的任务：

```js
const results = await Promise.allSettled([
  tools.read({ path: "a.txt" }),
  tools.read({ path: "b.txt" }),
]);
return results;
```

工具调用是真实的，不会因为脚本失败自动回滚。脚本在中间修改文件后抛错，文件仍然是修改后的状态。这一点和数据库事务完全不同。

## 输出协议

有三种把内容加入结果的方式：

```js
text("普通文本");
image({ type: "image", data: base64, mimeType: "image/png" });
console.log("调试信息");
```

`return` 的值也会作为文本 item 加入结果。字符串原样加入，其他值会 JSON 序列化。图片必须先以 `image()` 输出；不要把 base64 直接塞进 `return`，模型无法把一大串 base64 当图片阅读。

脚本正常结束时结果以 `Script completed` 开头，失败时以 `Script failed` 开头。失败会保留已经产生的部分输出，再附上 `Script error:`。

## 查找工具

模型不需要提前知道所有工具的完整 schema。`api()` 可以按命名空间或查询查找：

```js
const github = await api("mcp__github");
const search = await api({ query: "search code", namespace: "github" });
const all = ALL_TOOLS;
```

`searchTools(query, { limit, namespace })` 是另一个查找入口，返回 `{ name, description }[]`。`describeTool(name)` 返回一个工具的说明和签名，`describeNamespace(name)` 返回命名空间级信息。

这些查找结果帮助模型在脚本里写对方法名，但它们不会绕过工具暴露模式或权限检查。工具是否可调用仍由 Session 的 tool registry 和策略决定。

## 跨脚本保存小状态

脚本每次执行都是独立的，变量不会自动保留。少量状态可以用 store：

```js
const count = (await load("count")) ?? 0;
await store("count", count + 1);
return { count };
```

存储限制：

- 单个值最多 262144 字符 JSON。
- 全部值最多 1048576 字符。
- 只适合 ID、游标、摘要等小数据。
- 只有脚本成功结束时，写入才会保留。

每个成功写入的脚本会追加一个 `codemode-store` custom session entry。恢复会话时，分支路径上写入的值可恢复；其他分支的值不会混入。

## 非 LLM 模型

`models` 让脚本调用决策模型和图片模型，不调用聊天模型。典型用法：

```js
const model = await models.getModelOfType("classifier", "openai", "gpt-6-luna");
const result = await models.classify(model, {
  state: { message: "页面打不开" },
  questions: {
    urgent: {
      type: "bool",
      instructions: "是否需要立即回复？",
      criteria: { true: "影响正常使用", false: "不紧急" },
    },
  },
});
return result.answers;
```

`classify()` 和 `generateImages()` 每个脚本最多四个并发；更多调用会排队。它们不抛 Provider 错误，调用方要检查 `stopReason` 和 `errorMessage`。模型调用会计入会话成本。

## 执行限制

| 限制 | 值 |
|---|---|
| VM 内存 | 256 MB |
| 文本加图片输出 | 16,777,216 字符 |
| 输出 item 数 | 100,000 |
| 默认 worker 数 | 2 |
| store 单值 | 262,144 字符 |
| store 总量 | 1,048,576 字符 |

脚本在等待一个永远不会完成的 Promise、且没有待处理工具调用时会立即失败，因为没有定时器可用。

worker 数量可以通过 `PI_CODEMODE_MAX_WORKERS` 调整，但不要把它当作无限并发资源。被取消的 worker 在真正退出前仍占用槽位。

## 一个真实风格的执行 trace

假设模型写：

```js
const entries = await tools.read({ path: "data/events.jsonl" });
const lines = entries.trim().split("\n");
const errors = lines
  .map((line) => JSON.parse(line))
  .filter((event) => event.level === "error");
return { total: lines.length, errors: errors.length };
```

执行链可以理解为：

```mermaid
flowchart TD
    A["模型输出原始 JS"] --> B["Codemode 校验第一行选项"]
    B --> C["分配 QuickJS worker"]
    C --> D["执行 async 函数体"]
    D --> E["tools.read 进入 Agent 工具管线"]
    E --> F["读取文件并返回结果"]
    F --> D
    D --> G["JSON.parse / filter / return"]
    G --> H["结果序列化为文本和图片 item"]
    H --> I["返回模型上下文"]
```

模型只看到最终统计结果，而不是整个 JSONL 文件。

## 常见误解

1. “Codemode 可以读文件，所以沙箱有文件权限”。实际是工具替脚本读文件。
2. “代码在 Node 进程里执行”。QuickJS 是独立 VM，接口由宿主注入。
3. “脚本失败会撤销工具操作”。不会，调用是真实的。
4. “输出越大越好”。输出最终仍进入模型上下文，必须主动过滤和汇总。
5. “worker 可以无限开”。默认两个，任务会排队。
6. “模型可以启动另一个 Codemode”。脚本不能递归启动 Codemode。

## 自测与练习

1. 写一个 Codemode 脚本，读取 JSONL，统计每个 `type` 出现的次数，只返回前 10 项。
2. 为什么 `return await tools.read({ path: "huge.log" })` 通常不是好主意？
3. 用 `Promise.allSettled` 同时读取三个文件，并保留每个失败的原因。
4. 设计一个只保存游标的小状态流程，解释脚本失败时为什么不能保留游标。
5. 解释 `tools.read` 与 Node `fs.readFile` 的权限差别。

## 下一章

下一章看 TUI：Agent 的事件如何变成终端里的消息流、编辑器、状态栏和差分渲染。
