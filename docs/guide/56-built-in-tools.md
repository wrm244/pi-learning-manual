---
title: "第 56 章 内置工具"
description: "模型只会生成工具调用，真正读写文件和启动进程的是工具实现。本章理解：Pi 默认工具和可选工具分别是什么；`read`、`bash`、`edit`、`write` 的参数和输出语义；截断、二进制、图片和超大输出如何处理；…"
---

# 第 56 章 内置工具

## 本章目标

模型只会生成工具调用，真正读写文件和启动进程的是工具实现。本章理解：

- Pi 默认工具和可选工具分别是什么。
- `read`、`bash`、`edit`、`write` 的参数和输出语义。
- 截断、二进制、图片和超大输出如何处理。
- 为什么编辑必须针对原始文件校验唯一匹配。
- 文件级 mutation queue 解决什么问题。
- 工具错误如何变成模型能看到的 `toolResult`。

## 前置知识

- 读完第 22、26、34、44 章。
- 理解工具参数是不可信输入。
- 知道读写文件和执行 shell 都有真实副作用。

## 关键术语

| 术语 | 含义 |
|---|---|
| `read` | 带行范围、大小和二进制处理的文件读取工具 |
| `bash` | 通过子进程执行命令并收集输出的工具 |
| `edit` | 基于唯一文本匹配修改文件的工具 |
| `write` | 创建或覆盖文件的工具 |
| mutation queue | 同一进程内串行化文件修改的队列 |
| `full_output_path` | 截断后保存完整输出的文件路径 |

## 源码位置

```text
packages/coding-agent/src/core/tools/
packages/coding-agent/src/core/tools/read.ts
packages/coding-agent/src/core/tools/bash.ts
packages/coding-agent/src/core/tools/edit.ts
packages/coding-agent/src/core/tools/write.ts
packages/coding-agent/src/core/tools/truncate.ts
packages/coding-agent/src/core/tools/index.ts
```

默认工具是：

```text
read
bash
edit
write
```

可选工具包括 `grep`、`find`、`ls`、`powershell`。具体启用项由 CLI、设置或 SDK 决定，不要假设所有安装都相同。

## 工具调用的共同结构

一次工具调用至少有：

```ts
{
  toolCallId: string;
  toolName: string;
  arguments: Record<string, unknown>;
}
```

Pi 先查找工具、校验参数，再执行 `execute()`。成功时返回：

```ts
{
  content: [{ type: "text", text: "..." }],
  details: {},
  isError?: boolean;
}
```

工具可以返回图片块。文本结果会进入模型上下文，`details` 通常用于宿主渲染或后续 UI，不应被模型误当成正文。

```mermaid
flowchart TD
    Call["模型 toolCall"] --> Lookup["查找工具"]
    Lookup --> Parse["解析 / 校验参数"]
    Parse --> Start["tool_execution_start"]
    Start --> Pre["beforeToolCall"]
    Pre -->|block| Blocked["生成错误结果"]
    Pre -->|allow| Exec["execute()"]
    Exec --> Post["afterToolCall"]
    Post --> End["tool_execution_end"]
    Blocked --> End
    End --> Result["ToolResultMessage"]
```

## `read`

参数：

```ts
{
  path: string;
  offset?: number;
  limit?: number;
}
```

`offset` 和 `limit` 按行工作。文本读取有硬上限：

```ts
DEFAULT_MAX_LINES = 2000
DEFAULT_MAX_BYTES = 50 * 1024
```

先到者生效。文件被截断时，结果会告诉模型继续读取的 `offset`。大文件应分段读取，不能假设一次能拿到全部内容。

如果某一行本身就超过 50 KB，工具无法把它当作普通文本块切分，会提示改用 `bash` 的 `sed` 与 `head -c` 等命令查看。不要为了绕过限制而直接读入整个文件。

### 图片

`read` 支持常见图片格式，并把图片作为附件内容发送。是否真的能展示取决于模型能力。源码里可能出现类似 `imageUnsupportedByModel` 的标记，意思是“文件读到了，但当前模型接收不了这种图片”。

### 错误

- 文件不存在。
- 路径是目录。
- 权限不足。
- 编码或二进制内容不适合作为文本。

这些错误应变成 `isError: true` 的工具结果，让模型知道失败原因，而不是让整个进程崩掉。

## `bash`

参数：

```ts
{
  command: string;
  timeout?: number;
}
```

`timeout` 单位是秒。命令在 Session 的工作目录中运行。

关键行为：

- 同时返回 stdout 和 stderr。
- 输出截断保留尾部，因为命令最后几行通常包含错误摘要。
- 截断时完整输出会保存到临时文件，并返回 `full_output_path`。
- 非零退出码会变成 `isError: true`，但进程本身仍正常完成。
- 超时会杀掉整个进程树，避免只杀 shell 而留下子进程。

```mermaid
flowchart TD
    Begin["spawn(command)"] --> Stream["收集 stdout/stderr"]
    Stream --> Limit{"超过行数或字节?"}
    Limit -->|是| Tail["保留尾部并保存完整输出"]
    Limit -->|否| Whole["保留完整输出"]
    Tail --> Exit{"exit code"}
    Whole --> Exit
    Exit -->|0| Ok["成功 result"]
    Exit -->|非 0| Err["isError: true"]
    Exit --> Timeout["超时: 杀进程树"]
```

工具结果会附带足够的上下文，例如退出码、截断提示和完整输出路径。临时文件是资源，不应假设永久存在。

源码还会向子进程提供一些 Pi Session 相关信息，例如 `PI_SESSION_ID`、`PI_SESSION_FILE`、`PI_PROVIDER`、`PI_MODEL` 和 `PI_REASONING_LEVEL`。这些变量用于工具或脚本感知当前运行环境，不要把密钥暴露给不受信任的命令。

## `edit`

参数：

```ts
{
  path: string;
  edits: Array<{
    oldText: string;
    newText: string;
  }>;
}
```

核心规则：

1. 每个 `oldText` 必须在该文件的原始内容中唯一匹配。
2. 所有替换都针对同一份原始内容计算。
3. 多个编辑范围不能重叠。
4. 同一文件的多处修改应放进一次调用。

为什么不是“先替换第一处，再在结果上找第二处”？因为那样会让后续匹配依赖前一次修改，容易误改新生成的文本，且难以验证重叠范围。

```mermaid
flowchart LR
    Read["读取原始文件"] --> Find1["定位 edit 1"]
    Read --> Find2["定位 edit 2"]
    Find1 --> Check["检查唯一性与重叠"]
    Find2 --> Check
    Check -->|失败| Error["整次调用失败"]
    Check -->|成功| Apply["基于原始内容统一应用"]
    Apply --> Write["保留 BOM / 换行风格写入"]
```

`oldText` 不唯一时不要猜“第一处应该就是目标”。应增加上下文，让匹配唯一。

编辑成功后保留文件原有的 BOM 和换行风格。这个细节对 Windows 项目和生成文件很重要。

## `write`

参数：

```ts
{
  path: string;
  content: string;
}
```

`write` 会创建或覆盖文件，并自动创建父目录。它适合新文件或完整重写，不适合大文件里的小改动；后者应使用 `edit`。

### 大输出为什么留尾不留头

长命令或大文件的开头通常是环境信息与进度日志，结尾才包含错误堆栈、最终结果和退出状态。保留尾部，模型更容易判断“失败在哪一步”。

截断时还会给出 `full_output_path`：完整输出写到文件，模型看到尾部摘要和路径，需要细节时再用 `read` 精确取回。

注意两个上限：`read` 有单次大小与读取行数限制；超限可能先触发行数限制，也可能先触发体积限制，取决于具体实现。

## 文件 mutation queue

`edit` 和 `write` 共享同一文件的 mutation queue。原因是：

- 模型可能在同一批工具调用中修改同一个文件。
- 并行写入会让后写者覆盖先写者。
- 读后修改的逻辑需要稳定的串行顺序。

```mermaid
sequenceDiagram
    participant A as edit
    participant B as write
    participant Q as per-file queue
    participant F as file
    A->>Q: 请求修改 a.txt
    B->>Q: 请求修改 a.txt
    Q->>F: 执行 A
    F-->>Q: 完成
    Q->>F: 执行 B
    F-->>Q: 完成
```

这不是跨进程锁。两个 Pi 进程仍可能同时修改同一个文件，需要外部锁或避免共享工作区。

## 工具错误与模型

工具抛出的错误通常会被转换为错误结果：

```ts
{
  content: [{ type: "text", text: "文件不存在: ..." }],
  isError: true
}
```

模型可以据此调整参数、换路径或请求用户帮助。不要用进程级异常终止整个会话来传递普通的“文件没找到”。

## 安全边界

Pi 的内置工具没有文件系统、进程或网络沙箱。工具以 Pi 进程的操作系统权限运行。

因此：

- 项目 trust 不等于工具隔离。
- `bash` 能执行的命令取决于当前用户权限。
- `read` 能读的范围取决于文件系统权限。
- 扩展和工具都可能访问凭据、Session 历史和环境变量。

需要更强隔离时，应使用容器、受限用户、只读挂载或远程执行环境，而不是在提示词里写“请不要越界”。

### 四个工具像四个工位

| 工具 | 类比 | 输入要点 | 输出要点 |
|---|---|---|---|
| `read` | 取食材：按行取片段 | 路径、行范围、大小上限 | 文本或内容块；二进制/图片特殊处理 |
| `bash` | 开火：执行命令 | 命令字符串、工作目录、取消信号 | stdout/stderr、退出码、长输出截断 |
| `edit` | 精准替换：只改指定片段 | `oldText` 必须唯一 | 修改结果或“匹配不唯一”错误 |
| `write` | 整盘重写：创建或覆盖 | 完整目标内容 | 写入确认；覆盖前要确认用户意图 |

模型只会生成工具调用，真正碰文件系统和进程的是这些实现。理解每个工具的“输入边界”与“输出边界”，才能解释大多数工具失败。

## 工具结果为什么要截断

LLM 上下文有限。把几十 MB 日志塞进上下文既昂贵又会让模型忽略真正重要的尾部信息。截断策略应满足：

- 保留最可能包含错误的部分。
- 明确告诉模型被截断了。
- 给出完整输出位置或继续读取方式。
- 不伪造未读取的内容。

## 常见误解

### 误解一：`edit` 会逐条基于新文件查找

不会。匹配和重叠检查基于原始内容。

### 误解二：`bash` 非零退出就是 Pi 崩溃

不是。它是正常的工具失败结果，模型可以继续处理。

### 误解三：截断后模型已经看到完整输出

没有。必须读取 `full_output_path` 或继续分段读取。

### 误解四：同一文件的并发修改一定安全

只在同一 Pi 进程的 mutation queue 内安全。跨进程仍需外部协调。

## 自测

1. `read` 的两个上限是什么，哪个先触发？
2. `bash` 为什么保留尾部而不是头部？
3. `edit` 为什么要求 `oldText` 唯一？
4. `edit` 和 `write` 的 mutation queue 解决什么，不能解决什么？
5. 工具失败与进程崩溃分别应该如何处理？
6. 为什么项目 trust 不能替代安全沙箱？

7. 为什么 `read` 读图片时返回的是内容块而不是纯文本？
8. `bash` 超时后，为什么不能只看退出码？

### 参考答案

::: details 第 1 题 · read 的双重上限
两个上限是 `DEFAULT_MAX_LINES = 2000` 和 `DEFAULT_MAX_BYTES = 50 * 1024`，先到者生效。结果被截断时会告诉模型继续读取的 `offset`，所以大文件要分段读。

如果某一行本身就超过 50 KB，工具无法把它当普通文本块切分，会提示改用 `bash` 的 `sed`、`head -c` 等命令查看。不要为了绕过限制直接把整个文件读进上下文，那既昂贵又会挤掉真正需要的内容。
:::

::: details 第 2 题 · 为什么保留尾部
命令失败时最有价值的信息通常在最后几行：错误摘要、失败的断言、非零退出的原因。保留头部会得到启动日志，却丢掉真正的报错。

因此 `bash` 截断时保留尾部，同时把完整输出写到临时文件并返回 `full_output_path`。这个路径是资源而非永久地址；工具结果还会带上退出码和截断提示，让模型知道输出不完整。
:::

::: details 第 3 题 · 唯一匹配的作用
因为 `oldText` 是定位锚点。文件里同一段文本出现多次时，Pi 无法知道模型指的是哪一处；若默认改第一处，就可能改错位置，而且错误很难从结果里看出来。

所以源码要求每个 `oldText` 在原始内容中唯一匹配，所有替换都针对同一份原始内容计算，多个编辑范围不能重叠，任一项失败则整次调用失败。`oldText` 不唯一时应增加上下文让它唯一，而不是靠猜。
:::

::: details 第 4 题 · mutation queue 的边界
同一进程内，`edit` 和 `write` 共享按文件划分的 mutation queue，把对同一文件的修改串行化。模型可能在同一批工具调用里改同一个文件，并行写入会让后写者覆盖先写者，读后修改也需要稳定的串行顺序。

但它不是跨进程锁：两个 Pi 进程仍可能同时修改同一个文件，需要外部锁或避免共享工作区。队列只保证单进程内的顺序，不提供事务、回滚或跨进程一致性。
:::

::: details 第 5 题 · 工具失败与进程崩溃
工具失败应转换成错误结果，例如 `content` 里放“文件不存在: …”，并设 `isError: true`。模型据此调整参数、换路径或请求用户帮助；`bash` 非零退出码同样只是正常的工具失败，不代表 Pi 崩溃。

进程级异常不应拿来传递“文件没找到”这种普通错误，否则一个可恢复的失败会终止整个会话。真正的崩溃属于实现或资源问题，应在工具边界捕获并报告，而不是伪装成工具结果。
:::

::: details 第 6 题 · trust 不是沙箱
因为内置工具没有文件系统、进程或网络沙箱，全部以 Pi 进程的操作系统权限运行。trust 只决定项目级 settings、扩展和资源是否加载，加载后它们的权限与 Pi 相同。

所以 `bash` 能执行什么取决于当前用户，`read` 能读什么取决于文件权限，扩展和工具都可能接触凭据、Session 历史和环境变量。需要更强隔离时应使用容器、受限用户、只读挂载或远程执行环境，而不是在提示词里写“请不要越界”。
:::


::: details 第 7 题 · 模型需要的是图像本身

图片不是文本，转为字符串只会得到乱码或 base64，既占 token 又丢失视觉信息。内容块能把图片作为独立模态交给支持视觉的模型。

不支持视觉的模型收到图片块时，通常会看到“无法处理该内容”的提示；这时应先转成文字描述再发送。

:::

::: details 第 8 题 · 超时可能没有正常退出码

被取消的进程可能以信号终止、留下部分输出，甚至还在后台残留子进程。只看退出码会错过“输出不完整”和“进程仍在运行”的情况。

要同时检查 `AbortSignal`、stdout/stderr、退出原因，必要时清理子进程。网络类命令尤其要区分“超时”和“对端拒绝”。

:::


## 练习

1. 用 `read` 读取带行范围的片段，再读取图片，比较返回内容块。
2. 构造一段大输出触发截断，确认模型看到尾部摘要和完整输出路径。
3. 用 `edit` 修改一个重复出现的字符串，观察唯一匹配校验失败。
4. 同时发起两个写同一文件的请求，验证 mutation queue 的顺序。
5. 设计一个只允许读取、不允许写入的工具集合，并说明权限边界。

## 下一章

下一章看扩展如何在不修改 Pi 核心代码的情况下注册工具、拦截工具调用、添加命令，并参与 Session 和 System Prompt 的生命周期。
