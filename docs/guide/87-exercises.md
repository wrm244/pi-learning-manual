---
title: "第 87 章 分级练习册"
description: "本章不引入新概念，而是把全书内容变成可验收的练习。每个练习都有：目标：练哪个机制；任务：具体做什么；验收：怎样算完成；提示：卡住时先看哪里；扩展：有余力再做。"
---

# 第 87 章 分级练习册

## 本章目标

本章不引入新概念，而是把全书内容变成可验收的练习。每个练习都有：

- 目标：练哪个机制。
- 任务：具体做什么。
- 验收：怎样算完成。
- 提示：卡住时先看哪里。
- 扩展：有余力再做。

练习按难度递增。不要跳过验收标准，否则很容易“看起来能跑”，但没有真正掌握。

### 练习像健身，不是看教程

每个练习都给出目标、任务、验收、提示和扩展：目标说明练哪个机制，验收定义“怎样算完成”，提示只在卡住时看，扩展有余力再做。

每级至少做两个练习；卡住超过 30 分钟，先记录卡点，再回到对应章节，而不是硬扛或跳过验收。

## 怎么用

```mermaid
flowchart LR
    L1["Level 1<br/>语言与进程"] --> L2["Level 2<br/>异步与 I/O"]
    L2 --> L3["Level 3<br/>HTTP / SSE"]
    L3 --> L4["Level 4<br/>Agent Loop"]
    L4 --> L5["Level 5<br/>Session / Context"]
    L5 --> L6["Level 6<br/>Extension / MCP"]
    L6 --> L7["Level 7<br/>全栈与调试"]
```

建议：

1. 先做当前水平能独立完成的练习。
2. 卡住超过 30 分钟，再看提示，不要直接看答案。
3. 完成后用自己的话复述机制。
4. 每级至少完成两个练习，再进入下一级。

## Level 1：JavaScript 与 Node 基础

### 练习 1.1 值、引用与 JSON

目标：区分对象引用、浅拷贝和 JSON 深拷贝。

任务：

```js
const original = {
  name: "pi",
  tags: ["agent", "cli"],
  meta: { version: 1 },
};
```

分别创建：

- 直接赋值。
- 展开运算符浅拷贝。
- `structuredClone()` 深拷贝。
- `JSON.parse(JSON.stringify())` 深拷贝。

修改副本的 `tags` 和 `meta.version`，打印原对象。

验收：

- 能解释哪些副本影响了原对象。
- 能说出 JSON 深拷贝丢失哪些值（`undefined`、函数、`Date`、`Map`、`Set`）。

提示：先画内存引用图，再运行。

扩展：写一个 `deepClone()`，只支持 JSON 值，遇到不支持的类型抛错。

### 练习 1.2 闭包计数器

目标：理解闭包保存状态。

任务：实现：

```js
function createCounter() {
  // ...
}

const counter = createCounter();
counter.increment();
counter.increment();
console.log(counter.value()); // 2
```

验收：

- 不把计数放在全局变量。
- 两个 counter 实例互不影响。
- 能解释为什么 `value` 能读到外部变量。

提示：闭包是函数与其词法环境的组合。

扩展：增加 `reset()`，并保证返回值只读。

### 练习 1.3 ESM 模块边界

目标：理解 `export`、`import` 和模块缓存。

任务：创建三个文件：

```text
math.mjs
counter.mjs
main.mjs
```

要求：

- `math.mjs` 导出 `add` 和 `multiply`。
- `counter.mjs` 维护模块级计数，导出 `increment` 和 `getCount`。
- `main.mjs` 从两个模块导入并打印。

验收：

- 能解释模块只执行一次。
- 能解释为什么模块级变量在多个导入者之间共享。
- 知道 ESM 需要 `type: "module"` 或 `.mjs`。

提示：模块缓存是 ESM 的核心行为，不是 bug。

扩展：增加 default export，比较 named export 与 default export 的导入写法。

### 练习 1.4 Promise 顺序

目标：理解微任务和 `await` 顺序。

任务：预测输出，再运行验证：

```js
console.log("A");

setTimeout(() => console.log("B"), 0);

Promise.resolve().then(() => console.log("C"));

(async () => {
  console.log("D");
  await Promise.resolve();
  console.log("E");
})();

console.log("F");
```

验收：

- 能解释 `A D F C E B` 的顺序。
- 能区分宏任务、微任务和同步代码。

提示：`await` 之后的代码进入微任务队列。

扩展：把 `await Promise.resolve()` 换成 `await new Promise(setImmediate)`，观察顺序变化。

## Level 2：文件、流与子进程

### 练习 2.1 逐行读取大文件

目标：使用 `readline` 和 async iteration，不把整个文件读入内存。

任务：统计一个 JSONL 文件的行数和最后一个合法 JSON 对象。

要求：

- 空行跳过。
- 非法 JSON 行记录行号，不中断整个读取。
- 文件不存在时给出清晰错误。

验收：

- 处理 100 MB 文件时内存不随文件线性增长。
- 能解释为什么 `readFile` 不适合这个场景。

提示：`createReadStream` + `readline.createInterface`。

扩展：支持 `--grep` 参数，只统计包含关键词的行。

### 练习 2.2 原子写文件

目标：避免写入中断留下半个文件。

任务：实现 `writeFileAtomic(path, data)`：

1. 写入同目录临时文件。
2. `fsync`。
3. `rename` 到目标路径。
4. 失败时清理临时文件。

验收：

- 并发写同一路径不会产生交错内容。
- 进程在 rename 前崩溃，原文件仍完整。
- 临时文件名唯一。

提示：`rename` 在同一文件系统内是原子的。

扩展：增加文件权限参数。

### 练习 2.3 子进程超时与取消

目标：正确清理子进程。

任务：封装 `runCommand(command, args, { timeoutMs, signal })`：

- 收集 stdout 和 stderr。
- 超时先 `SIGTERM`，2 秒后 `SIGKILL`。
- 支持外部 `AbortSignal`。
- 返回退出码和信号。

验收：

- 超时后没有残留进程。
- 取消后 Promise 尽快 reject。
- stdout 超过上限时停止缓冲。

提示：POSIX 下可以杀进程组；Windows 使用 `taskkill /T /F`。

扩展：支持流式回调，而不是只在结束时返回全部输出。

## Level 3：HTTP 与 SSE

### 练习 3.1 最小 JSON API

目标：理解请求体、状态码和错误边界。

任务：实现：

```text
POST /api/items
GET  /api/items
GET  /api/items/:id
```

要求：

- 请求体上限 64 KB。
- 非法 JSON 返回 400。
- 不存在返回 404。
- 创建成功返回 201 和 `Location`。

验收：

- 响应头包含正确 `Content-Type`。
- 不在错误响应中泄露堆栈。
- 读取请求体有大小限制。

提示：先写 `readJson()`，再写路由。

扩展：增加 `If-Match` 或版本号，处理并发更新。

### 练习 3.2 SSE 事件流

目标：实现可断线、可心跳的 SSE。

任务：

- `GET /api/events` 返回 `text/event-stream`。
- 每 15 秒发送注释心跳。
- 客户端断开时清理定时器和监听器。
- 支持 `Last-Event-ID` 重放。

验收：

- 代理不缓冲（本地用 `curl -N` 验证）。
- 断开后服务端监听器数量下降。
- 重连不会重复发送已确认事件。

提示：每个事件有 `id:` 字段，浏览器重连会带 `Last-Event-ID`。

扩展：实现慢客户端检测和有限缓冲。

### 练习 3.3 背压

目标：理解 `res.write()` 返回 false 的含义。

任务：让 SSE 每秒发送 1000 条事件，客户端故意慢读。

要求：

- 监听 `drain`。
- 缓冲区超过阈值时断开客户端。
- 记录丢弃或断开次数。

验收：

- 内存不无限增长。
- 快客户端不受影响。
- 能解释为什么不能忽略返回值。

提示：Node 的可写流有高水位线。

扩展：用 `Readable.from()` 和 `pipeline()` 改写。

## Level 4：Agent Loop

### 练习 4.1 最小工具循环

目标：手写“模型 -> 工具 -> 模型”的循环。

任务：使用 fake model：

1. 第一次返回 `toolCall`。
2. 执行本地 `count_lines`。
3. 回填 `toolResult`。
4. 第二次返回最终文本。

验收：

- `toolCallId` 正确关联。
- 未知工具返回错误结果，不崩溃。
- 设置最大轮数，防止死循环。

提示：参考第 80 章，但自己重写。

扩展：支持多个工具并行调用，并按源顺序回填结果。

### 练习 4.2 工具错误分类

目标：区分参数错误、执行错误和协议错误。

任务：给工具循环增加：

- 参数 schema 校验失败 -> `isError: true`，不执行工具。
- 工具抛错 -> `isError: true`，保留错误消息。
- 模型返回未知工具 -> `isError: true`，提示可用工具。
- 达到最大轮数 -> 终止并返回原因。

验收：

- 每种错误都有稳定错误码或类型。
- 错误不会让进程退出。
- 错误结果能进入下一轮上下文。

提示：不要在 catch 中只写 `console.log`。

扩展：增加 `terminate: true`，让某个工具结果直接结束循环。

### 练习 4.3 流式事件

目标：把 Provider 的增量事件映射成 UI 事件。

任务：实现事件：

```text
start
text_start / text_delta / text_end
thinking_start / thinking_delta / thinking_end
toolcall_start / toolcall_delta / toolcall_end
done
error
```

验收：

- delta 只追加，不重复。
- `done` 只发一次。
- 取消时发 `error` 或明确的 aborted 事件。
- 工具参数是增量拼接后才解析。

提示：不要在每个 delta 上重新解析完整 JSON。

扩展：把事件同时写入 JSONL 和 SSE。

## Level 5：Session 与上下文

### 练习 5.1 追加式树

目标：实现最小 Session 树。

任务：

- 每条 entry 有 `id`、`parentId`、`timestamp`、`type`。
- 维护 `leafId`。
- `getBranch(leafId)` 从 leaf 回溯到 root。
- `branch(targetId)` 只移动 leaf。

验收：

- 分支后旧 entry 仍在文件里。
- 恢复时只加载当前分支。
- 能解释为什么不能删除旧 entry。

提示：树是逻辑结构，文件是追加日志。

扩展：实现 `fork`，把指定路径复制到新文件。

### 练习 5.2 上下文投影

目标：把 Session entry 转换成模型消息。

任务：

- `message` entry 直接转换。
- `custom` entry 跳过。
- `custom_message` 转成 user message。
- `compaction` 用摘要替换旧消息。
- `context_edit` 替换指定内容。

验收：

- 原始 entry 不被修改。
- 投影结果可重复生成。
- 能打印“模型实际看到的消息”。

提示：先写纯函数，再接入文件读写。

扩展：增加 token 估算和预算裁剪。

### 练习 5.3 Compaction

目标：理解压缩只改变下一次请求。

任务：

1. 生成 20 条消息。
2. 触发一次 compaction。
3. 追加 `compaction` entry。
4. 下一次投影只保留摘要和最近消息。

验收：

- 原始 20 条消息仍在文件中。
- 投影结果不包含被压缩的旧消息。
- 失败时保留原上下文，不破坏 Session。

提示：摘要失败要可回退。

扩展：实现 manual / threshold / overflow 三种触发原因。

## Level 6：Extension 与 MCP

### 练习 6.1 只读工具扩展

目标：写一个安全的自定义工具。

任务：实现 `count_lines`：

- 只读 UTF-8 文本。
- 参数是相对路径。
- 拒绝绝对路径和 `..` 越界。
- 支持 `AbortSignal`。
- 输出有大小上限。

验收：

- 不存在的文件返回清晰错误。
- 二进制文件不崩溃。
- 取消后不再读取。

提示：用 `resolve()` 和 `relative()` 判断越界。

扩展：增加 `maxBytes` 参数和分页。

### 练习 6.2 权限 gate

目标：在执行前阻止危险操作。

任务：

- 拦截 `bash` 中的 `rm -rf`、`sudo`、`chmod 777`。
- 有 UI 时要求确认。
- 无 UI 时默认拒绝。
- 每次决定追加审计 entry。

验收：

- 拒绝原因清晰。
- 被阻止的调用没有副作用。
- 审计记录只在当前分支可见。

提示：正则不是完整 shell 解析，不要宣称强安全。

扩展：增加允许列表和只读模式。

### 练习 6.3 MCP 桥接

目标：把外部 MCP 工具接入 Agent。

任务：

1. 连接 filesystem Server。
2. 列出工具。
3. 只保留只读工具。
4. 包装成 `AgentTool`。
5. 限制输出为 20 KB。

验收：

- 工具名合法且不重复。
- schema 有 `type: "object"` 和 `properties`。
- `isError` 正确传递。
- `AbortSignal` 能取消调用。

提示：先跑通 `listTools()`，再做包装。

扩展：增加 `read_mcp_resource` 和资源链接处理。

## Level 7：全栈与调试

### 练习 7.1 最小全栈 Agent

目标：把 HTTP、SSE、JSONL 和 fake model 串起来。

任务：实现第 84 章的应用，并增加：

- `POST /api/runs/:id/abort`。
- `GET /api/runs/:id` 状态查询。
- 幂等键。
- 并发上限。
- 优雅退出。

验收：

- 浏览器能流式看到文本。
- 断线后能重连并补发事件。
- 进程退出时写入 `run_end`。
- 重复提交不创建新 run。

提示：先保证单 run 正确，再加并发和恢复。

扩展：把 fake model 换成 Pi SDK，等待 `agent_settled`。

### 练习 7.2 故障注入

目标：练习定位跨层问题。

任务：故意制造以下故障，并写出排查记录：

1. RPC stdout 混入 `console.log`。
2. SSE 被代理缓冲。
3. 工具不传 `AbortSignal`。
4. Session 文件最后一行截断。
5. 子进程忽略 SIGTERM。
6. 扩展在无 UI 模式调用 `confirm()`。

验收：

- 每个故障都能用事件、日志或文件证据定位。
- 修复后有回归测试或可重复验证步骤。

提示：先记录“症状 -> 假设 -> 验证 -> 结论”。

扩展：给每个故障写一个自动化测试。

### 练习 7.3 源码追踪

目标：把源码阅读变成可验证的输出。

任务：选一个真实问题，例如“为什么 `agent_end` 后还有事件”，产出：

1. 一次最小复现。
2. 关键事件序列。
3. 涉及的源文件和函数。
4. 修复或解释。
5. 一张 Mermaid 时序图。

验收：

- 结论能从源码和运行结果共同证明。
- 不依赖猜测的行号。
- 能向别人讲清楚。

提示：用 `rg` 搜索符号，再用编辑器跳转引用。

### 四级评价分别要求什么

| 等级 | 要求 |
|---|---|
| 通过 | 功能可运行，验收项全部满足 |
| 良好 | 有错误处理、资源清理和清晰命名 |
| 优秀 | 有测试、边界说明和安全考虑 |
| 精通 | 能解释设计取舍，能定位跨层问题 |

“能跑”只是第一级；真正的掌握是把边界、清理和取舍说清楚。

## 评分标准

| 等级 | 标准 |
|---|---|
| 通过 | 功能可运行，验收项全部满足 |
| 良好 | 有错误处理、资源清理和清晰命名 |
| 优秀 | 有测试、边界说明和安全考虑 |
| 精通 | 能解释设计取舍，能定位跨层问题 |

## 自测

1. 你现在能独立完成哪一级？
2. 哪个练习最能暴露你的薄弱点？
3. 你是否能不看正文复述 Agent Loop？
4. 你是否能解释 Session 树与文件的关系？
5. 你是否能说清楚扩展为什么不是沙箱？

6. 为什么“功能能跑”不等于通过？
7. 为什么卡住 30 分钟要回到对应章节？


### 参考答案

::: details 第 1 题 · 用验收标准判断等级
不要凭“看懂了”回答，用本章的验收项做证据：能不看提示独立完成、全部验收项通过、并且能用自己的话复述机制，才算这一级完成。

一个可执行的判断表：Level 1 能解释 `A D F C E B` 的微任务顺序；Level 2 能写出原子写和带超时的子进程封装；Level 3 能用 `curl -N` 验证 SSE 不被缓冲；Level 4 能跑通带 `toolCallId` 回填的最小循环；Level 5 能从 `leafId` 打印当前分支。任一条做不到，就先留在那一级，按“每级至少两个练习”的节奏补齐。
:::

::: details 第 2 题 · 用卡点和验收找薄弱项
最有效的信号不是“哪题最长”，而是“哪题卡住超过 30 分钟、或哪条验收项反复做不出来”。把卡点记下来，它通常指向一个具体机制，而不是整章内容。

例如：说不出为什么并发写不产生交错内容 → Level 2 原子写；SSE 在本地正常但代理后卡住 → Level 3 响应头与心跳；工具被反复调用 → Level 4 的 `toolCallId` 回填；恢复后分支不对 → Level 5 的 `leafId`；扩展在无 UI 模式调用 `confirm()` → Level 6 的 `ctx.hasUI` 检查。按这个映射回到对应章节重读，比从头再读一遍有效。
:::

::: details 第 3 题 · 复述 Agent Loop 的检查点
合格的复述应覆盖顺序与边界：`agent_start` → `turn_start` → `transformContext` → `convertToLlm` → Provider 流式请求 → assistant 消息 → 工具执行 → tool result → `turn_end` → 判断是否还有下一 turn → `agent_end`。

还要说出三件事：`AgentMessage` 与 LLM `Message` 不是同一类型，`convertToLlm()` 会过滤 UI-only 消息；工具结果按 `toolCallId` 关联并按源顺序回填；`finishTurn()` 决定结束、继续还是保持正常调度。能讲清这三处，才算真的理解循环，而不是背下事件名。
:::

::: details 第 4 题 · 文件是日志，树是视图
Session 文件是追加式 JSONL：entry 只追加、不删除，每条带 `id` 和 `parentId`。树是读取时由 `leafId` 加 `parentId` 还原出来的逻辑结构，两者不是一回事。

所以 `branch()` 只移动 leaf，旧 entry 仍留在文件里；`getBranch(leaf)` 从 leaf 回溯出当前分支，`buildSessionProjection()` 再把 entry 投影成模型上下文；`createBranchedSession()` 只复制指定路径到新文件。能解释“为什么不能删除旧 entry”（否则重放和分支都会失效），这题就算过关。
:::

::: details 第 5 题 · 扩展是进程内的策略层
扩展运行在 Pi 进程里，权限 gate 只是在 tool call 执行前做一次“允许 / 拒绝”判断，它自己不构成隔离边界：被放行的工具仍可启动子进程、读写文件、访问网络，扩展代码也可以直接 `import fs` 或 `child_process`。

本章练习 6.2 的提示已经把边界说清楚：正则匹配 `rm -rf` 不是完整的 shell 解析，不能宣称强安全。真正的隔离要靠独立进程、受限用户或容器。把 gate 当沙箱，会让“已经拦过”变成虚假的安全感；正确的说法是“gate 降低误操作风险，沙箱负责限制影响范围”。
:::


::: details 第 6 题 · 验收项才是门槛

示例往往只覆盖正常路径；没清理定时器、没处理错误、没关流的代码也能“跑一次”，但会在并发、断线或取消时暴露问题。

逐条对照验收项，能区分“偶然成功”和“机制正确”。

:::

::: details 第 7 题 · 卡点指向具体机制

卡住通常不是整章不会，而是某个边界没建立：SSE 被缓冲、toolCallId 没回填、leafId 不对。

把卡点映射到章节重读，比从头到尾再看一遍更快，也更容易形成可迁移的理解。

:::

## 下一章

下一章进入附录：术语表、命令速查、常见问题和主题索引。
