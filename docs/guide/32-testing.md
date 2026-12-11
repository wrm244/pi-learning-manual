---
title: "第 32 章 测试：node:test 与真实边界"
description: "学会写小而可靠的行为测试，理解 Pi 为什么使用不同的测试运行器，以及如何避免测试依赖真实付费模型、真实用户目录和不确定的网络。"
---

# 第 32 章 测试：node:test 与真实边界

## 本章目标

学会写小而可靠的行为测试，理解 Pi 为什么使用不同的测试运行器，以及如何避免测试依赖真实付费模型、真实用户目录和不确定的网络。

## 前置知识

- 会写返回值和抛错的普通函数。
- 知道 `async/await` 和临时目录。
- 理解测试输入应尽量固定。

## 关键术语

| 术语 | 含义 |
|---|---|
| 行为测试 | 检查外部可观察结果，而不是内部实现细节 |
| 断言 | 用代码表达“实际值应该等于什么” |
| 测试隔离 | 每个测试不共享会被修改的全局状态 |
| faux provider | 测试用的假模型提供者，不访问真实 API |
| 临时目录 | 测试专用的短生命周期文件夹 |
| flaky 测试 | 因时间、网络或共享状态而偶发失败的测试 |

### 测试像消防演习

| 测试里的东西 | 演习类比 | 作用 |
|---|---|---|
| 断言 | 验收清单 | 明确“什么算通过” |
| faux provider | 假火和假烟 | 模拟模型返回，不真的花钱、不联网 |
| 临时目录 | 隔离演习场 | 不碰用户真实文件 |
| 假时间 / 假随机 | 调快钟表 | 让不稳定的输入变成确定的 |

测试的核心不是“证明代码正确”，而是**当代码被改坏时，有人第一时间知道**。所以一个好测试必须可重复、隔离、只关心外部可观察的行为。

测行为不测实现：调用方关心的是“输入 A 得到输出 B”，不是“内部调用了某个函数几次”。后者只在少数场景（如必须验证取消动作确实发出）才合理。

## 测试验证什么

测试不是证明代码永远正确。它验证在给定输入和环境里，某个可观察行为符合预期。

好的测试通常包含三段：

```text
arrange  准备输入和环境
act      调用被测函数
assert   检查输出、错误或副作用
```

例如：

```js
import test from "node:test";
import assert from "node:assert/strict";

function add(a, b) {
  return a + b;
}

test("add returns the sum", () => {
  const result = add(2, 3);
  assert.equal(result, 5);
});
```

## node:test

Node 自带测试运行器：

```bash
node --test test/example.test.js
```

常见断言：

```js
assert.equal(actual, expected);        // ==
assert.deepEqual(actual, expected);    // 深比较
assert.throws(() => fn(), /message/);  // 期望抛错
await assert.rejects(promise, /error/); // 期望异步失败
```

严格模式：

```js
import assert from "node:assert/strict";
```

它会使用更严格的比较规则，通常更适合新代码。

## Vitest

Pi 的大多数包使用 Vitest：

```json
{
  "scripts": {
    "test": "vitest --run"
  }
}
```

测试文件常见形式：

```ts
import { describe, expect, it } from "vitest";

describe("parsePrompt", () => {
  it("rejects an empty string", () => {
    expect(() => parsePrompt("")).toThrow("non-empty");
  });
});
```

`describe` 分组，`it` 或 `test` 描述一个行为。`--run` 表示执行一次后退出，不进入 watch 模式。

`packages/tui` 使用 `node:test`，因为它是 Node 原生能力，依赖更少。其他包使用 Vitest，获得更丰富的 mock、快照和并发能力。

## 测行为，不测实现细节

不推荐把私有变量、调用次数和内部顺序写死。优先测试公共行为：

```ts
// 好：验证结果
expect(buildSessionProjection(entries)).toEqual(expectedMessages);

// 差：验证内部调用了哪个 helper 三次
expect(internalHelper).toHaveBeenCalledTimes(3);
```

内部实现可以重构，行为契约不应随意改变。只有顺序本身是契约时，才测试顺序，例如事件序列。

## 异步测试

测试返回 Promise 或使用 `async`：

```ts
it("waits for the agent to settle", async () => {
  const result = await runOnce();
  expect(result).toBe("done");
});
```

不要漏掉 `await`：

```ts
it("wrong", () => {
  expect(runOnce()).resolves.toBe("done"); // 测试可能先结束
});
```

对于取消行为，要显式等待取消完成：

```ts
const controller = new AbortController();
const promise = startWork(controller.signal);
controller.abort();
await expect(promise).rejects.toThrow();
```

## 临时目录

文件系统测试不应写真实项目或用户主目录。使用 `mkdtemp`：

```js
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = await mkdtemp(join(tmpdir(), "pi-test-"));
try {
  // 在 dir 中测试
} finally {
  await rm(dir, { recursive: true, force: true });
}
```

清理必须放在 `finally`，否则断言失败会留下垃圾文件。

## 隔离用户环境

Pi 的仓库测试脚本 `test.sh` 会创建临时 `HOME`，并清空大部分环境变量。原因是 Pi 会读取：

```text
~/.pi/agent/settings.json
~/.pi/agent/sessions/
~/.pi/agent/mcp-auth.json
```

如果测试直接使用真实 HOME，就可能读到开发者的凭据、已有 Session，甚至触发真实 Provider 请求。

不要绕过隔离脚本去运行需要环境的测试。

## 假 Provider

测试 Agent 时，不要让测试调用真实付费模型。`packages/coding-agent/test/suite/` 使用 harness 和 faux provider，生成可预测的响应。

测试应验证：

- 请求消息如何组装。
- 工具调用如何执行。
- 事件顺序是否正确。
- 错误、取消和重试如何处理。

而不是验证某个模型今天会回答什么。

## 时间与随机数

依赖 `Date.now()`、随机 ID 或真实时间的测试会不稳定。优先注入时钟或 ID 生成器。无法注入时，只断言格式和关系，不断言具体值：

```ts
expect(entry.id).toMatch(/^[0-9a-f]{8}$/);
expect(Date.parse(entry.timestamp)).not.toBeNaN();
```

## 测试文件系统边界

测试 JSONL 时，至少覆盖：

- 正常一行一个对象。
- 空行。
- 最后一行没有换行符。
- 非法 JSON。
- 超大行或截断行。
- 读取中途关闭。

这些是真实日志文件会遇到的边界，不是抽象边角料。

## 测试命令

在仓库根运行全部非 e2e 测试：

```bash
./test.sh
```

不要直接运行 `npm test`，除非用户明确要求；完整套件可能包含需要环境变量和外部服务的 e2e 测试。

只运行一个 Vitest 文件：

```bash
node node_modules/vitest/dist/cli.js --run packages/agent/test/specific.test.ts
```

或在该包目录：

```bash
cd packages/agent
node ../../node_modules/vitest/dist/cli.js --run test/specific.test.ts
```

只运行一个 `node:test` 文件：

```bash
node --test packages/tui/test/specific.test.ts
```

### 失败信息按这个顺序读

1. **实际值与期望值**：`deepEqual` 会打印两边，先看差异落在哪个字段。
2. **第一个失败**：后面的失败常是连锁反应，从最早的那个查起。
3. **异步残留**：未 `await` 的 Promise、超时、未清理的定时器都会制造“测试通过但进程不退”。
4. **环境污染**：真实 HOME、端口、网络、当前时间都会让测试在别人机器上失败。
5. **构建产物**：导入了旧 `dist/` 时，改源码不会让测试变化——先确认测的是哪份代码。

## 测试失败怎么读

按顺序看：

1. 失败断言的实际值和期望值。
2. 第一个失败的测试，不要只看最后的汇总。
3. 是否有未处理的 Promise 或超时。
4. 是否受真实 HOME、网络、端口或时间影响。
5. 是否是构建产物过期。

不要为了让测试变绿而删除断言。先判断断言是否表达了真实契约。

## 实验

写一个 `parseJsonLine`，要求：

- 输入字符串。
- 空行返回 `undefined`。
- 非法 JSON 抛出带行号的错误。
- 合法 JSON 返回对象。

为每种行为写一个 `node:test` 测试，再故意破坏实现，确认测试能发现。

## 自测

1. 为什么测试不应读取真实用户目录？
2. `deepEqual` 和 `equal` 的区别是什么？
3. 为什么异步测试必须 `await`？
4. 什么情况下可以测试内部调用次数？
5. 为什么 Agent 测试应使用 faux provider？
6. 为什么测试要用 `mkdtemp`，而不是固定的 `/tmp/test` 目录？
7. 为什么伪造时间比 `await sleep(5)` 更稳定？


### 参考答案

::: details 第 1 题 · 为什么不读真实用户目录
Pi 会读取 `~/.pi/agent/settings.json`、`sessions/`、`mcp-auth.json` 等。测试若用真实 HOME，会读到开发者的凭据和已有 Session，结果依赖机器状态、无法复现，甚至触发真实 Provider 请求和计费。

所以仓库的 `test.sh` 会创建临时 HOME 并清空大部分环境变量；不要绕过隔离脚本去跑需要环境的测试。
:::

::: details 第 2 题 · `deepEqual` 与 `equal`
`equal` 比较的是值本身（严格模式下规则更严），适合原始类型；`deepEqual` 递归比较对象和数组的结构与内容。

比较两个对象时用 `equal` 只看引用，几乎永远不相等，应该用 `deepEqual`。新代码通常导入 `node:assert/strict`，采用更严格的比较规则。
:::

::: details 第 3 题 · 异步测试为什么必须 `await`
不 `await` 时测试函数立刻返回，断言还没执行完，测试就被判定通过；失败可能变成未处理的 rejection，或在下一个测试里才爆出来。

`expect(runOnce()).resolves.toBe(...)` 这种写法同样漏了 `return` 或 `await`。异步测试要 `async` + `await`，取消场景用 `await expect(promise).rejects.toThrow()` 等取消真正完成。
:::

::: details 第 4 题 · 何时可以测内部调用
默认不测。内部实现可以重构，调用次数不是行为契约，写死“调用了某个 helper 三次”会让无害重构变红。

只有调用次数或顺序本身就是外部契约时才测：事件序列、去重、重试次数、必须只执行一次的外部副作用。即便如此也应优先断言可观察结果。
:::

::: details 第 5 题 · 为什么用 faux provider
真实模型不确定、要付费、可能限流，测试会又慢又 flaky。faux provider 生成可预测的响应，让测试聚焦于 Pi 自己的编排：请求消息如何组装、工具调用如何执行、事件顺序、错误/取消/重试如何处理。

验证的是 Agent 的行为契约，而不是某个模型今天会回答什么。`packages/coding-agent/test/suite/` 的 harness 就是这样做的。
:::

::: details 第 6 题 · 隔离与可重复

固定路径会被上一次运行、并行测试或其他程序污染：残留文件让“第一次通过、第二次失败”。`mkdtemp` 每次生成唯一目录，测试结束可安全删除，多个测试并行也不会互相踩踏。

同理，测试不应读真实 HOME 或真实网络配置——那是在拿用户的机器当测试夹具。

:::

::: details 第 7 题 · 确定的输入才有确定的测试

`sleep(5)` 依赖真实调度：机器忙时 5ms 可能变成 50ms，断言就可能提前或延后触发。伪造时钟（`Date.now`、定时器）让“时间推进”成为可精确控制的输入，测试瞬间完成且结果稳定。

规则是：凡是影响断言的外部因素（时间、随机、网络、文件系统），都要在测试边界替换成可控版本。

:::
## 练习

1. 给 `parseJsonLine` 增加“空行返回 `undefined`”测试，并故意改坏实现确认测试失败。
2. 写一个失败的 `assert.deepEqual`，观察实际值和期望值的差异。
3. 用 `mkdtemp` 创建临时目录，测试写入文件后再删除。
4. 用 `AbortSignal` 测试一个超时行为，确保测试不依赖真实网络。
5. 找出一个可以直接测试内部调用的场景，说明为什么通常更偏好测试外部行为。

## 下一章

下一章把包、TypeScript 和测试串起来，解释 monorepo 的构建顺序与包边界。
