# 第 67 章 Schema 与运行时校验

## 本章目标

模型会输出参数，扩展会读取配置，MCP server 会返回工具定义。这些值跨越了 TypeScript 无法检查的运行时边界。`@earendil-works/pi-schema` 解决的是：

- 用一个普通的 JSON Schema 描述可接受的值。
- 在运行时快速判断值是否有效。
- 出错时给出稳定、可定位的 JSON Pointer 路径。
- 把 TypeScript 类型和运行时 schema 绑定在一起。
- 对模型产生的宽松参数做受控转换。

本章不要求你成为 JSON Schema 规范专家，但要求你理解“类型声明不等于运行时校验”。

## 前置知识

先读第 11、17、19、31、41、58 章。重点理解对象、JSON、联合类型、TypeScript 类型擦除和工具参数。

## 为什么需要运行时 schema

看下面这段 TypeScript：

```ts
type ReadArgs = {
  path: string;
  offset?: number;
};
```

编译后，`ReadArgs` 会被擦除。运行时收到 `{ path: 123 }` 或 `{ offset: "ten" }` 时，TypeScript 不会替你检查。

Agent 工具的参数来自模型，必须按不可信输入处理：

```mermaid
flowchart LR
    M["模型输出<br/>JSON 参数"] --> P["解析 JSON"]
    P --> V{"schema 校验"}
    V -->|有效| E["tool.execute()"]
    V -->|无效| R["返回结构化错误<br/>模型可修正"]
    E --> O["工具结果"]
```

如果没有校验，错误会深入到业务代码，可能变成文件路径错误、数据库异常或更危险的操作。

## 基本 API

```ts
import {
  compile,
  int,
  obj,
  oneOf,
  opt,
  str,
  type Static,
} from "@earendil-works/pi-schema";

const Read = obj({
  path: str({ minLength: 1 }),
  offset: opt(int({ minimum: 1 })),
  mode: oneOf(["text", "binary"]),
});

type Read = Static<typeof Read>;
// { path: string; mode: "text" | "binary"; offset?: number }
```

关键点：

- builder 返回的是普通 JSON Schema 对象。
- `Static<typeof Read>` 从 schema 推断 TypeScript 类型。
- 同一个 schema 可以发给模型、写入配置文件，也可以交给 validator。

`Read` 的值大致是：

```json
{
  "type": "object",
  "properties": {
    "path": { "type": "string", "minLength": 1 },
    "offset": { "type": "integer", "minimum": 1 },
    "mode": { "enum": ["text", "binary"] }
  },
  "required": ["path", "mode"],
  "additionalProperties": false
}
```

这不是双重维护：builder 只是构造普通 JSON Schema 的辅助工具。

## 编译一次，反复校验

```ts
const read = compile(Read);

if (read.check(value)) {
  console.log(value.path); // 类型被收窄为 Read
}
```

schema 编译成普通闭包，不使用 `eval`，因此适合严格 CSP 环境。不同 API 的用途：

| API | 输入 | 输出 | 适用 |
|---|---|---|---|
| `check(value)` | 任意值 | boolean | 只关心是否有效 |
| `errors(value)` | 任意值 | 错误数组 | 需要告诉用户或模型哪里错了 |
| `validate(value)` | 任意值 | `{ ok, value/errors }` | 同时需要值和错误 |
| `coerce(value)` | 任意值 | 转换后的值 | 宽松输入转换 |
| `parse(value)` | 任意值 | `{ ok, value/errors }` | 先转换再校验 |

前三个始终存在。`coerce()` 和 `parse()` 只有在 `compile(schema, { coerce: true })` 后才有。

```mermaid
flowchart TD
    A["compile(schema)"] --> B{"需要错误详情?"}
    B -->|否| C["check(value)"]
    B -->|是| D["validate(value)"]
    D --> E{"需要宽松转换?"}
    E -->|否| F["返回 value 或 errors"]
    E -->|是| G["compile(..., { coerce: true })"]
    G --> H["parse(value)"]
```

错误示例：

```ts
read.errors({ offset: 0, extra: true });
// [
//   { path: "/path", keyword: "required", message: "missing" },
//   { path: "/mode", keyword: "required", message: "missing" },
//   { path: "/offset", keyword: "minimum", message: "expected >= 1" },
//   { path: "/extra", keyword: "additionalProperties", message: "unknown field" }
// ]
```

`path` 使用 JSON Pointer。空字符串表示根，`/path` 表示根对象的 `path` 字段，`/items/0` 表示数组第一项。

## Builder 速查

| builder | 接受的值 |
|---|---|
| `str()` | 字符串 |
| `num()` | 数字 |
| `int()` | 整数 |
| `bool()` | 布尔值 |
| `nul()` | `null` |
| `unknown()` | 任意值 |
| `lit(value)` | 固定字面量 |
| `oneOf([...])` | 枚举中的一个 |
| `obj({...})` | 默认关闭的对象 |
| `arr(item)` | 同类型数组 |
| `tuple([...])` | 固定长度元组 |
| `map(value)` | 字符串键到同类型值的对象 |
| `union([...])` | 多分支联合 |
| `nullable(schema)` | 值或 `null` |
| `bytes()` | `Uint8Array` |
| `bigint()` | `bigint` |
| `unsafe<T>(schema)` | 不做 TypeScript 级检查 |
| `recursive<T>(id, fn)` | 递归结构 |
| `opt(schema)` | 可选字段 |

常见约束：

- `str({ minLength, maxLength, pattern, format })`
- `num({ minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf })`
- `arr(item, { minItems, maxItems, uniqueItems })`
- `obj(fields, { open: true })`

`default` 只是 annotation，不会在验证时自动插入值。

## 关闭对象是默认行为

```ts
const Args = obj({
  path: str(),
});
```

默认生成 `additionalProperties: false`。因此：

```ts
compile(Args).check({ path: "a.txt", extra: 1 }); // false
```

这适合工具参数，因为未知字段通常意味着模型误解了接口。确实需要扩展字段时才使用 `{ open: true }`。

## 按 tag 分派联合

分栏消息适合写成 tagged union：

```ts
const Block = union([
  obj({ kind: lit("text"), text: str() }),
  obj({ kind: lit("image"), width: int({ minimum: 0 }) }),
]);
```

当对象有统一的 `lit()` tag 时，validator 只看匹配的分支。这带来两个好处：

- 不需要对每个分支都跑一遍。
- 错误定位在 tag 上，而不是模糊的“所有分支都失败”。

```mermaid
flowchart TD
    A["收到 { kind }"] --> B{"kind 匹配哪个 lit?"}
    B -->|text| C["校验 text 分支"]
    B -->|image| D["校验 image 分支"]
    B -->|未知| E["在 /kind 报错"]
```

如果 union 的多个分支都可能匹配同一形状，validator 需要更复杂的判断。为了清晰与性能，优先设计有明确 tag 的数据。

## 递归结构

树、表达式和嵌套 block 需要递归 schema：

```ts
type Tree = {
  name: string;
  children: Tree[];
};

const Tree = recursive<Tree>("Tree", (self) =>
  obj({
    name: str(),
    children: arr(self),
  }),
);
```

TypeScript 无法从递归 builder 自动推断完整类型，所以这里必须显式写 `Tree`。递归 schema 的 `id` 在同一份 schema 内必须唯一。

## 宽松输入与 coercion

模型经常把数字写成字符串：

```json
{ "path": "a.txt", "offset": "10", "mode": "text" }
```

此时可以编译一个可转换 validator：

```ts
const read = compile(Read, { coerce: true });

const result = read.parse({
  path: "a.txt",
  offset: "10",
  mode: "text",
});

if (result.ok) {
  result.value.offset; // number
}
```

`coerce()` 会复制它改变的路径，不修改原对象；如果没有变化，则返回原值本身。`parse()` 先转换，再校验。

转换要谨慎：

- 不是所有字符串都应该变成数字。
- `"10abc"` 不应被随意接受。
- 工具描述应尽量要求正确的 JSON 类型。
- coercion 是兼容层，不是模糊输入的许可证。

不要为了“让模型调用成功”而无限放宽 schema。安全边界上的严格性比容错更重要。

## 引用与其他 schema

`compile()` 可以接收手写 JSON Schema、TypeBox 1.x schema 或其他来源的 schema。

常用选项：

```ts
const validator = compile(schema, {
  draft: "7",              // 或 "2020-12"
  formats,                 // 启用 format 检查
  schemas: { ... },        // 为远程 $ref 提供文档
  unresolvedRefs: "reject",// 悬空 ref 只拒绝该位置
  coerce: true,
});
```

默认 draft 是 2020-12。`format` 在没有传入 `formats` 时只是 annotation，不会检查。MCP server 等外部 schema 可能有悬空 `$ref`，这时 `unresolvedRefs: "reject"` 比直接抛错更适合容错读取。

该包通过 2,222 / 2,223 个官方 core tests，不是“每一个测试都通过”。写文档或评估时不要把它夸大成完全一致实现。

## 在工具边界上的完整流程

```mermaid
sequenceDiagram
    participant Model
    participant Agent
    participant Schema
    participant Tool

    Model-->>Agent: toolCall(name, raw arguments)
    Agent->>Agent: 解析 JSON
    Agent->>Schema: parse / validate
    alt 参数有效
        Schema-->>Agent: typed value
        Agent->>Tool: execute(value, context)
        Tool-->>Agent: content / details
    else 参数无效
        Schema-->>Agent: JSON Pointer errors
        Agent-->>Model: tool result isError=true
        Note over Model: 下一次可据此修正参数
    end
```

错误应是结构化的，便于模型理解。不要只返回一句“invalid input”。

## 常见错误

### 错误 1：只写 TypeScript 类型

类型在编译后消失。凡是来自 JSON、网络、文件或模型的值，都需要运行时检查。

### 错误 2：用类型断言跳过校验

```ts
const args = raw as ReadArgs;
```

这只是让 TypeScript 闭嘴，没有检查任何字段。

### 错误 3：默认对象允许任意字段

工具参数通常应是 closed object。未知字段可能隐藏拼写错误或注入尝试。

### 错误 4：把 `default` 当赋值

JSON Schema 的 `default` 是说明性 annotation。需要默认值应在业务代码里显式合并。

### 错误 5：错误路径丢了

只说 `expected object` 无法帮助模型修正。保留 `path` 和 `keyword`，才能精确指出哪个字段错了。

## 自测

1. 为什么 TypeScript 类型不能替代运行时 schema？
2. `check()`、`errors()` 和 `validate()` 的取舍是什么？
3. `compile(schema, { coerce: true })` 多了哪些 API？
4. `obj()` 默认是否允许额外字段？
5. tagged union 为什么比无 tag 的 union 更容易校验和报错？
6. 为什么 `default` 不会自动出现在验证后的值里？

## 练习

1. 为“读取文件”工具定义 `path`、`offset`、`limit`、`mode` 四个字段，要求 `offset >= 1`，`limit` 可选。
2. 写一个 tagged union，表示 `text`、`image`、`toolCall` 三种 block。
3. 用 `parse()` 接受 `{ limit: "20" }`，检查结果类型和错误路径。
4. 写一个递归树 schema，并手写合法与非法输入各两个。
5. 阅读一个内置工具的 schema，说明它为什么选择 closed object 或 open object。

## 下一章

下一章进入 Telemetry：如何在不把业务数据泄露到日志的前提下，记录 Agent 的耗时、错误和调用关系。
