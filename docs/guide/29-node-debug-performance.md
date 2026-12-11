# 第 29 章 调试与性能分析

## 本章目标

掌握排查 Node 程序的基本工具：日志、断点、异常追踪、事件循环诊断、CPU 分析和 Pi 自带的 debug/timing 入口。目标不是记住全部参数，而是知道问题属于哪一类。

## 先缩小问题

遇到问题时先分类：

- 启动失败：参数、环境变量、模块路径、依赖、权限。
- 请求失败：网络、认证、超时、状态码、协议帧。
- 逻辑错误：数据结构、状态时序、错误被吞掉。
- 卡住：等待未完成的 Promise、子进程、流或锁。
- 进程不退出：定时器、监听器、服务器、子进程未关闭。
- 性能差：重复工作、同步 I/O、巨大字符串、CPU 热点。

先复现最小案例，再打开更多日志。直接在大项目里猜通常更慢。

## `console` 与 stderr

```js
console.log("普通输出");
console.error("诊断信息");
```

对于 RPC 或 JSON 模式，stdout 可能是协议数据，诊断必须写 stderr：

```js
process.stderr.write("debug: loading session\n");
```

Pi 的 RPC 文档明确规定 stdout 只用于协议记录，stderr 用于诊断。违反这一点会破坏客户端解析。

## 带上下文的日志

```js
function log(event, fields) {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(),
    event,
    ...fields,
  }));
}

log("tool_start", { name: "read", callId: "call-1" });
```

结构化日志更容易筛选。不要记录密钥、完整认证头或敏感文件内容。

## 捕获未处理异常

```js
process.on("uncaughtException", (error) => {
  console.error("uncaughtException", error);
  process.exitCode = 1;
});

process.on("unhandledRejection", (reason) => {
  console.error("unhandledRejection", reason);
  process.exitCode = 1;
});
```

这两个钩子用于最后诊断和清理，不应作为正常业务错误处理。捕获后进程状态可能已经不可靠。

Pi 的交互模式会为未捕获异常安装最后处理逻辑，恢复终端状态并尽可能写入崩溃日志。阅读：

```text
packages/coding-agent/src/modes/interactive/interactive-mode.ts
packages/coding-agent/src/core/crash-log.ts
```

## `node --inspect`

```bash
node --inspect main.mjs
```

默认监听 `127.0.0.1:9229`。在 Chrome 打开 `chrome://inspect` 可以连接：

- 设置断点。
- 单步执行。
- 查看调用栈和变量。
- 观察异步调用链。

启动时暂停：

```bash
node --inspect-brk main.mjs
```

让容器外访问时使用：

```bash
node --inspect=0.0.0.0:9229 main.mjs
```

这会扩大攻击面，只应在受控网络使用。

## `--trace-uncaught`

```bash
node --trace-uncaught main.mjs
```

未捕获异常时输出更完整的创建和执行信息。异步代码中错误可能在远离抛出位置的地方出现，这个选项有帮助。

## `--trace-warnings`

```bash
node --trace-warnings main.mjs
```

显示警告产生的位置。依赖或 API 弃用警告经常只有加上它才能定位。

## `NODE_OPTIONS`

```bash
NODE_OPTIONS="--trace-warnings" node main.mjs
```

它会把选项传给 Node。不要在生产环境无条件继承任意 `NODE_OPTIONS`，它可能改变调试、安全或实验行为。

## CPU 性能分析

使用内置 profiler：

```bash
node --cpu-prof main.mjs
```

结束后生成 `.cpuprofile` 文件，可以在 Chrome DevTools 的 Performance 面板打开。重点看：

- 哪个函数占用最多自身时间。
- 是否存在大量重复编译或 JSON 解析。
- 是否有长同步任务阻塞事件循环。

也可以用：

```bash
node --prof main.mjs
node --prof-process isolate-*.log
```

先找热点，不要凭感觉优化。

## 事件循环延迟

定期测量定时器延迟：

```js
let last = performance.now();

setInterval(() => {
  const now = performance.now();
  const delay = now - last;
  last = now;
  if (delay > 100) {
    console.error(`event loop delay: ${delay.toFixed(1)}ms`);
  }
}, 50);
```

同步大计算、巨大 JSON、阻塞文件写入和大量微任务都可能造成延迟。

## 内存排查

```bash
node --inspect main.mjs
```

在 DevTools 的 Memory 面板：

- 拍堆快照，比较对象数量。
- 观察是否有无限增长的数组、Map、缓存。
- 检查事件监听器是否累积。
- 检查闭包是否意外保留大对象。

常见泄漏：

- 全局数组只增不减。
- 定时器未清理。
- EventEmitter 监听器未移除。
- Session 或工具结果未释放。
- 长连接断开后仍保留回调。

## 卡住问题

检查是否存在：

```js
await new Promise(() => {}); // 永不完成
```

```js
server.listen(3000); // 有意保持进程存活
```

```js
setInterval(() => {}, 1000); // 未清理
```

```js
child.stdin.write(data); // 未 end，子进程一直等待
```

读取跨进程协议时，如果等待某个事件但该事件永远不会发出，客户端就会卡住。需要超时和取消。

## Pi 的调试入口

交互模式中有：

```text
/debug
```

它会将渲染终端行和当前 Session 消息写入 agent 目录的 `pi-debug.log`。路径由 `getDebugLogPath()` 生成：

```ts
return join(getAgentDir(), `${APP_NAME}-debug.log`);
```

注意：命令行参数和实际构建可能改变应用名，具体路径以当前安装为准。

启动耗时可以通过 `packages/coding-agent/src/core/timings.ts` 观察。`main.ts` 和 `sdk.ts` 调用 `time()` 记录资源加载等阶段，最后用 `printTimings()` 输出。

## 测试作为调试工具

最小复现写成测试，比反复手工输入更可靠：

```js
import test from "node:test";
import assert from "node:assert/strict";

test("parses a tool result", () => {
  const result = { type: "toolResult", isError: false };
  assert.equal(result.isError, false);
});
```

运行单个测试文件：

```bash
node --test test/example.test.ts
```

仓库的完整测试规则见 `AGENTS.md`。本手册不要求你运行 `npm test`；需要真实测试时按项目规则执行。

## 调试 Agent 问题时按层排查

从下往上：

1. Provider 是否返回了流？
2. 流事件是否解析成 assistant message？
3. Agent Loop 是否收到 tool call？
4. 工具参数是否通过校验？
5. 工具结果是否以 tool result 回填？
6. Session 是否写入正确 entry？
7. UI/RPC 是否收到事件？
8. `agent_settled` 是否出现？

定位到第一层异常，再看上一层。不要一上来修改 UI 或系统提示。

## 自测

1. 为什么 RPC 模式下诊断日志不能写 stdout？
2. `--inspect` 与 `--trace-uncaught` 分别解决什么问题？
3. 事件循环延迟突然升高可能是什么原因？
4. 进程不退出时应检查哪些资源？
5. 调试 Agent 时为什么应该按层定位，而不是同时修改多个模块？

## 在 Pi 中继续观察

阅读 `packages/coding-agent/src/core/timings.ts` 和 `packages/coding-agent/docs/usage.md` 中 `/debug` 的说明。尝试在一次本地启动中记录各阶段耗时，再判断慢在资源加载、模型请求还是工具执行。

下一章：[第 30 章 npm、package.json 与 workspaces](30-npm-workspaces.md)。
