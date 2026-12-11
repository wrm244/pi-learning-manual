---
title: "第 55 章 System Prompt、Skill 与模板"
description: "理解模型每次请求前看到的“静态说明”从哪里来：System Prompt 为什么按 section 组织；`customPrompt`、`appendSystemPrompt`、`forceSystemPrompt` 的区别；…"
---

# 第 55 章 System Prompt、Skill 与模板

## 本章目标

理解模型每次请求前看到的“静态说明”从哪里来：

- System Prompt 为什么按 section 组织。
- `customPrompt`、`appendSystemPrompt`、`forceSystemPrompt` 的区别。
- Skill 如何被广告给模型，又如何在需要时加载全文。
- Prompt Template 如何把 `/name args` 展开成消息文本。
- 项目资源为什么要先经过 trust。

## 前置知识

- 读完第 34、45、51 章。
- 理解 Markdown 文本和模板变量。
- 知道 system prompt 不是用户消息。

## 关键术语

| 术语 | 含义 |
|---|---|
| system prompt | 每次请求都发送给模型的行为说明和资源清单 |
| preamble | 默认系统提示的主要说明部分 |
| Skill | 带 `SKILL.md` 的可按需加载能力包 |
| Prompt Template | `/name args` 展开成消息文本的模板 |
| 资源发现 | 从全局和项目目录收集提示、Skill 与模板 |
| trust | 决定项目级资源是否允许加载 |

## 源码位置

```text
packages/coding-agent/src/core/system-prompt.ts
packages/coding-agent/src/core/skills.ts
packages/coding-agent/src/core/prompt-templates.ts
packages/coding-agent/docs/skills.md
packages/coding-agent/docs/prompt-templates.md
```

## System Prompt 不是一整段硬编码字符串

Pi 把提示词拆成有顺序的 section。默认结构是：

```text
preamble
tools
rules
docs
skills
model
cwd
project_context
addendum
```

`preamble` 是普通文本，不加标签。其他 section 会变成：

```text
<rules>
...
</rules>
```

这样做的目的不是“排版好看”。Session 可以记录一个 system message 的 section patch，模型下一轮可以只看到发生变化的 section，而不是重复整段提示词。

```mermaid
flowchart TD
    Base["基础 preamble"] --> Tools["tools"]
    Tools --> Rules["rules"]
    Rules --> Docs["docs"]
    Docs --> Skills["skills 摘要"]
    Skills --> Model["model 身份"]
    Model --> Cwd["cwd"]
    Cwd --> Project["project_context"]
    Project --> Addendum["addendum"]
    Addendum --> Message["SystemMessage.sections"]
```

## 三个入口的区别

```ts
interface BuildSystemPromptOptions {
  customPrompt?: string;
  forceSystemPrompt?: string;
  appendSystemPrompt?: string;
  // ...
}
```

| 选项 | 效果 |
|---|---|
| `customPrompt` | 替换默认 preamble，其他默认 section 仍可生成 |
| `appendSystemPrompt` | 作为 `addendum` 追加，不替换默认 preamble |
| `forceSystemPrompt` | 完全替换整个提示词，不再生成 section |

`forceSystemPrompt` 适合宿主完全接管提示词。它会让 Pi 无法再按 section 做细粒度更新，因此不要拿它做普通追加。

## 默认 section 做什么

### tools

只列出声明给模型、且有摘要的可见工具。隐藏工具可能仍能通过其他工具间接访问，但不应出现在直接工具列表里。

### rules

根据当前工具组合生成约束。例如没有 `grep`、`find`、`ls` 时，可能提示使用 `bash` 做文件操作。工具自己的 guidelines 和配置提供的 `promptGuidelines` 也会合并进来，并去重。

### docs

告诉模型 Pi 自己的文档和示例在哪里。只有在用户询问 Pi、其 SDK、扩展、主题、Skill 或 TUI 时才需要读取。

### skills

只放每个 Skill 的名称、描述和路径，不放全文。这样启动时不会把所有 Skill 的详细说明塞进上下文。

### project_context

来自项目上下文文件，例如仓库根目录的说明。内容会包在带有路径的 `<project_instructions>` 标签中，便于模型区分来源。

### cwd

当前工作目录。源码会把反斜杠归一化为 `/`，避免 Windows 路径在提示词里造成歧义。

## section 名称限制

自定义 section 名必须匹配：

```text
/^[a-z][a-z0-9_-]*$/
```

并且不能叫 `preamble`。非法名称会直接抛错。

这不是可以绕过的 UI 校验，而是提示词协议的一部分：section 名会成为 XML 标签，后续 patch 要依赖同名标签定位。

## section patch

`diffSystemPromptSections()` 比较“模型当前已经看到的 section”和“本次想要的 section”：

- 新值不同：写入新内容。
- 新值不存在：写入 `null` 删除旧 section。
- 完全一样：不产生 patch。

```ts
const patch = diffSystemPromptSections(previous, current);
// undefined 表示没有变化
```

这要求调用方理解“当前模型看到的内容”不能只从本次 options 猜。Session 中重放出来的 system message 才是权威基线。

### 系统提示像一本分层手册

| 来源 | 作用 | 关系 |
|---|---|---|
| preamble | 默认说明与工具使用规则 | 基础层 |
| `customPrompt` | 替换整份默认提示 | 整体覆盖，容易丢默认规则 |
| `appendSystemPrompt` | 在默认提示后追加自定义说明 | 叠加，通常更安全 |
| `forceSystemPrompt` | 强制使用指定提示 | 用于测试或特殊模式 |
| section patch | 只替换/插入某个命名段落 | 粒度最细，可定位 |

把提示拆成 section 的价值在于**可维护**：扩展只改自己负责的那一段，不会无意中覆盖工具规则；排查“模型为什么不遵守指令”时，也能逐段比对最终提示。

## Skill 是什么

Skill 是一个包含 `SKILL.md` 的目录：

```text
pdf-tools/
├── SKILL.md
├── scripts/
│   └── extract.sh
├── references/
│   └── formats.md
└── assets/
```

`SKILL.md` 以 frontmatter 开始：

```markdown
---
name: pdf-tools
description: Extract text and tables from PDF files. Use when reading, converting, or inspecting PDFs.
---

# PDF tools

Read references/formats.md before converting a document.
```

名称最长 64 字符，只允许小写字母、数字和连字符，不能以连字符开头或结尾，也不能有连续两个连字符。描述最长 1024 字符。

## Skill 的两阶段加载

```mermaid
sequenceDiagram
    participant Disk as Skills 目录
    participant Prompt as System Prompt
    participant Model as 模型
    participant File as SKILL.md
    Disk->>Prompt: 名称 + 描述 + 路径
    Prompt->>Model: 启动时只发摘要
    Model->>File: 判断需要后读取全文
    File-->>Model: 详细步骤和引用文件
```

第一阶段是发现和广告，第二阶段是按需读取。它减少了无关上下文，但也意味着模型可能漏掉相关 Skill。需要强制加载时使用：

```text
/skill:pdf-tools extract report.pdf
```

斜杠命令后的参数会作为用户请求追加到加载的 Skill 指令后。

如果 frontmatter 设置：

```yaml
disable-model-invocation: true
```

则该 Skill 不应由模型自动选择，只能显式调用。

## Skill 的边界

- Skill 是指令和资源，不是运行在宿主进程里的扩展代码。
- Skill 可以要求模型运行脚本，但脚本是否执行仍经过工具和权限边界。
- 项目 Skill 只有项目被 trust 后才加载。
- 名称冲突保留第一个发现结果并产生警告。
- 无效 frontmatter 通常产生警告，缺失描述的 Skill 不会加载。

不要把项目里的 `SKILL.md` 当成无害文本：它可能指示模型读写文件或执行命令。先审查，再授予项目 trust。

## Prompt Template 是什么

Template 是一个 Markdown 文件，文件名就是命令名。例如：

```text
~/.pi/agent/prompts/review.md
```

内容：

```markdown
---
description: Review staged git changes
argument-hint: "[focus]"
---
Review the staged changes. Focus on ${1:-correctness, security, and error handling}.
```

用户输入 `/review concurrency`，Pi 在消息进入 Agent 前把它展开为完整文本。

```mermaid
flowchart LR
    Input["/review concurrency"] --> Cmd{"扩展命令?"}
    Cmd -->|否| Skill["Skill 命令展开"]
    Skill --> Template["Prompt Template 展开"]
    Template --> Message["User message"]
    Cmd -->|是| Handler["扩展 handler"]
```

扩展的 `input` 钩子先看到原始输入；扩展命令可以拦截同名模板。Skill 命令和模板展开发生在普通消息之前。

## 模板参数语法

| 语法 | 结果 |
|---|---|
| `$1`、`$2` | 单个位置参数 |
| `$@` 或 `$ARGUMENTS` | 所有参数用空格连接 |
| `${1:-default}` | 第一个参数，没有则用默认值 |
| `${@:-default}` | 所有参数，没有则用默认值 |
| `${@:N}` | 从第 N 个开始的所有参数 |
| `${@:N:L}` | 从第 N 个开始的 L 个参数 |

参数解析类似 shell 的引号：

```text
/review "API compatibility"
```

会给第一个参数传入带空格的 `API compatibility`。不要假设它等同于简单的 `split(" ")`。

### Skill 两阶段加载像先看目录再借书

启动时，系统提示只放 Skill 的**索引**（名称与简短描述），模型据此判断“这件事要不要读某本手册”；真正需要时才加载 `SKILL.md` 全文。

这样做既省 token，又让扩展可以按需注入细节。项目级 Skill 还要过 trust：未信任的项目不能自动加载其中的说明，因为 Skill 文本本身也是会被模型执行的指令。

但 trust 只是“许可加载”，不是沙箱：一旦加载，Skill 的文字就进了提示词，仍可能诱导模型做危险操作。真正的安全边界仍是工具权限与用户确认。

## 资源位置与 trust

常见位置：

```text
~/.pi/agent/prompts/
.pi/prompts/
~/.agents/skills/
.agents/skills/
~/.pi/agent/skills/
.pi/skills/
```

项目位置的资源只有 trust 后加载。trust 决定资源是否被读取和执行，不是安全沙箱；Skill 最终仍可能引导模型调用有权限的工具。

## 一个可调试的检查顺序

当“模型没有按 Skill 或模板工作”时，按顺序检查：

1. 文件是否在 Pi 实际发现的位置。
2. 是否先通过了项目 trust。
3. 文件名和 frontmatter 是否合法。
4. 是否被同名扩展命令或 Skill 覆盖。
5. 模板参数是否按预期解析。
6. 修改后是否执行了 `/reload`。
7. system prompt 的 `skills` 或自定义 section 是否真的出现。

不要先改模型提示词来猜问题。

## 常见误解

### 误解一：Skill 全文会在启动时进入上下文

不会。启动时只广告名称、描述和路径。

### 误解二：`customPrompt` 会替换所有段落

它只替换 preamble。需要整个替换时使用 `forceSystemPrompt`。

### 误解三：模板可以执行逻辑

模板只做文本展开，不是脚本，也不是扩展。

### 误解四：trust 会限制 Skill 的脚本

不会。trust 只决定项目资源是否加载。实际命令执行仍取决于工具配置和操作系统权限。

## 自测

1. 为什么 system prompt 要拆成 section，而不是一整段文本？
2. `customPrompt`、`appendSystemPrompt`、`forceSystemPrompt` 分别影响什么？
3. Skill 启动时进入提示词的内容有哪些？
4. `/skill:name` 与模型自动读取 Skill 有何区别？
5. 模板的 `$@` 和 `${@:2}` 分别是什么？
6. 为什么项目 Skill 需要 trust，但 trust 仍不是沙箱？

7. 系统提示里只放 Skill 索引而不是全文，对 token 预算有什么好处？
8. 模板展开出的消息与用户直接输入，在安全上有什么区别？

### 参考答案

::: details 第 1 题 · 为什么要拆 section
默认提示词由有序 section 组成：preamble、tools、rules、docs、skills、model、cwd、project_context、addendum。除 preamble 外，每个 section 会成为同名 XML 标签，例如 `<rules>…</rules>`。

拆开的核心目的是增量更新：Session 可以记录 system message 的 section patch，下一轮只发送发生变化的 section，而不是重复整段提示词。section 还能按当前工具组合生成内容，例如没有 `grep`、`find`、`ls` 时提示改用 `bash`；`tools` 也只列可见且有摘要的工具。
:::

::: details 第 2 题 · 三个提示词入口
`customPrompt` 只替换默认 preamble，tools、rules、skills 等默认 section 仍会生成；`appendSystemPrompt` 作为 `addendum` 追加，不改动 preamble 和其他 section；`forceSystemPrompt` 完全替换整个提示词，不再生成任何 section。

因此普通追加应使用 `appendSystemPrompt`。`forceSystemPrompt` 适合宿主完全接管提示词，但会让 Pi 失去按 section 做细粒度更新的能力，不能拿它当追加用。
:::

::: details 第 3 题 · Skill 只广告索引
只放每个 Skill 的名称、描述和路径，不放 `SKILL.md` 全文。启动时模型看到的是一份索引，判断某个 Skill 相关后再自己去读全文。

这样避免把所有 Skill 的详细说明一次性塞进上下文，代价是模型可能漏掉相关 Skill；需要强制加载时用 `/skill:name`。名称最长 64 字符、描述最长 1024 字符，缺失描述的 Skill 不会加载。
:::

::: details 第 4 题 · 显式调用与自动读取
`/skill:name args` 是用户显式调用，直接加载对应 Skill 全文，斜杠后的参数会作为用户请求追加到加载的指令之后，不依赖模型是否判断出相关性。

模型自动读取则完全依赖 `skills` section 里的名称和描述：描述不准确、任务措辞不匹配时就可能不读。若 frontmatter 写了 `disable-model-invocation: true`，该 Skill 不应由模型自动选择，只能显式调用。
:::

::: details 第 5 题 · 模板参数位置语法
`$@`（也可写作 `$ARGUMENTS`）表示所有参数用空格连接后的整体；`${@:2}` 表示从第 2 个参数开始到末尾的所有参数，`${@:2:3}` 则再限制取 3 个。

参数解析类似 shell 引号：`/review "API compatibility"` 会把带空格的 `API compatibility` 作为第一个参数，所以不能假设它等于简单的 `split(" ")`。单个位置参数用 `$1`、`$2`，缺省值写成 `${1:-default}`。
:::

::: details 第 6 题 · trust 与沙箱的区别
项目 Skill 的 `SKILL.md` 不是无害文本：它可以指示模型读写文件、执行命令，从而改变行为，所以 Pi 在加载项目资源前先做 trust 决策；未信任项目里的 Skill 根本不会被发现和广告。

但 trust 只是加载开关，不是沙箱。它不限制 Skill 引导出的脚本：脚本是否执行仍经过工具参数校验、`tool_call` 拦截和操作系统权限。真正隔离要靠容器、低权限用户或只读文件系统，先审查内容再授予 trust。
:::


::: details 第 7 题 · 把“可能用到”变成“确实用到才付费”

每个请求都发送所有 Skill 全文，会长期占用上下文窗口；只发索引，模型在判断需要时再通过工具读取全文，把成本推迟到真正使用的那一刻。

代价是多一次工具往返。对少量高频 Skill，直接全文注入反而更简单——这是一个按使用频率权衡的设计。

:::

::: details 第 8 题 · 模板是可信作者写的快捷方式

Prompt Template 由用户或项目预先定义，展开时按参数规则替换，属于“已编写好的输入”；而用户在输入框里的文字是即时、不可信的内容。

因此不要让用户参数直接拼接成系统级指令或 shell 参数。模板应该被当作输入生成器，而不是权限提升通道。

:::


## 练习

1. 把系统提示拆成 section，标出哪些来自默认、哪些来自用户追加。
2. 创建两个 Skill，比较启动时 system prompt 只放索引与手动加载全文后的差异。
3. 写一个带 `$@` 的 Prompt Template，再用 `/name a b` 运行。
4. 在 `customPrompt`、`appendSystemPrompt`、`forceSystemPrompt` 中任选两个比较输出。
5. 从未信任项目加载 Skill，确认 trust 在哪一步阻止它。

## 下一章

下一章进入 `packages/coding-agent/src/core/tools/`，看模型实际能调用的 `read`、`bash`、`edit`、`write` 如何处理参数、截断、错误和文件并发。
