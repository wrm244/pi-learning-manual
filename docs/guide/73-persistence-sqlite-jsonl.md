---
title: "第 73 章 JSONL 与 SQLite 持久化"
description: "Agent 应用需要保存对话、工具结果、运行状态和事件。内存数据在进程退出后会消失，崩溃时还可能留下半条记录。本章比较两类常见持久化：追加式 JSONL 日志；关系型 SQLite 数据库；安全追加 JSONL，并处理最后一行被截断的情况；…"
---

# 第 73 章 JSONL 与 SQLite 持久化

## 本章目标

Agent 应用需要保存对话、工具结果、运行状态和事件。内存数据在进程退出后会消失，崩溃时还可能留下半条记录。本章比较两类常见持久化：

- 追加式 JSONL 日志。
- 关系型 SQLite 数据库。

读完后你应当能：

- 安全追加 JSONL，并处理最后一行被截断的情况。
- 理解为什么 Pi Session 使用追加式树结构。
- 使用 `node:sqlite` 建表、事务和 WAL。
- 设计最小迁移，避免破坏已有数据。
- 根据读写模式选择 JSONL 或 SQLite，而不是只看“哪个流行”。

## 前置知识

先读第 22、25、47、53、62 章。尤其要理解 JSONL、Stream、Session entry 和 Durable 的提交概念。

## 两种存储的心智模型

```mermaid
flowchart TB
    Event["一次运行产生事件"]
    Event --> Choice{"如何读取?"}
    Choice -->|"顺序回放<br/>追加为主"| JSONL["JSONL append log"]
    Choice -->|"按 ID / 状态 / 时间查询<br/>事务更新"| SQLite["SQLite"]
    JSONL --> JFile["一个或多个 .jsonl 文件"]
    SQLite --> DB["一个 .db 文件 + WAL"]
```

JSONL 把每行作为一个独立 JSON 对象。它适合：

- 追加式事件日志。
- 审计和调试。
- 顺序恢复；
- 人类可直接 `tail` 或 `jq` 查看。

SQLite 适合：

- 需要索引和条件查询。
- 多条记录必须原子更新。
- 数据量增大后不能全量载入内存。
- 需要状态机、任务队列或文档版本。

### 两种存储像记账本与账务系统

| 维度 | JSONL | SQLite |
|---|---|---|
| 心智模型 | 只往末尾写一行 | 有表、索引、事务的数据库 |
| 查看 | `cat`/`tail` 直接读 | 需要查询工具 |
| 查询 | 全量回放 | 索引与条件查询 |
| 原子性 | 自己实现 | 内建事务 |

Pi Session 用 JSONL 保存对话树：每条 entry 有 `id` 与 `parentId`，`leafId` 决定当前分支。移动分支只是改 leaf，不删除旧历史。

Durable 同时提供 JSONL 与 SQLite storage；选哪个取决于访问方式，不是“数据库一定更高级”。

## JSONL 追加

```js
import { open } from "node:fs/promises";

async function appendJsonl(path, value) {
  const file = await open(path, "a", 0o600);
  try {
    await file.write(`${JSON.stringify(value)}\n`);
    await file.sync();
  } finally {
    await file.close();
  }
}
```

`JSON.stringify` 默认把对象压成一行。不要在对象里预先放未转义的换行分隔多个记录。每次写入通常只有一行。

`file.sync()` 把数据刷新到存储设备。它提高崩溃后的可靠性，但每次调用都有成本。Pi 和 Durable 会根据重要性选择是否同步；高频事件可以批量提交，关键提交不能只依赖操作系统缓存。

### 追加不是事务

一次 `write` 可能只写入了部分字节，进程也可能在写入中途崩溃。结果是最后一行没有完整换行或 JSON 不完整。恢复时应区分：

- 文件末尾没有换行的残行：视为未提交，忽略或截断。
- 中间存在完整但非法 JSON 的行：这是损坏，不能静默跳过。
- 合法完整行但业务字段缺失：通过 schema 校验拒绝。

```mermaid
flowchart TD
    Open["打开 JSONL"] --> Read["逐行读取"]
    Read --> Complete{"以换行结束?"}
    Complete -->|否| Ignore["忽略末尾残行<br/>或安全截断"]
    Complete -->|是| Parse{"JSON 合法?"}
    Parse -->|否| Error["报告 corruption"]
    Parse -->|是| Validate["校验 schema / seq"]
    Validate --> Apply["应用到状态"]
    Apply --> Read
    Ignore --> Done["恢复到已提交前缀"]
    Error --> Stop["拒绝继续写入<br/>需要人工修复"]
```

一个按块读取的简化恢复器：

```js
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

async function readJsonlPrefix(path, apply) {
  const input = createReadStream(path, { encoding: "utf8" });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let lineNumber = 0;

  for await (const line of lines) {
    lineNumber += 1;
    if (line === "") continue;

    let value;
    try {
      value = JSON.parse(line);
    } catch (error) {
      throw new Error(`corrupt JSONL at line ${lineNumber}`, { cause: error });
    }
    await apply(value, lineNumber);
  }
}
```

`readline` 会自动去掉行尾换行，但不能告诉你最后一行是否原本有换行。需要更严格判断时，应按字节扫描并在最后一个 `\n` 处截断。完整实现还要处理大行上限、UTF-8 解码错误和读取期间的并发写入。

## 从 Pi Session 学追加式设计

Pi 的 Session JSONL 不是“每次保存整个对话”。它追加一条条 entry，每条有 `id` 和 `parentId`，形成一棵树。当前 `leafId` 决定哪条分支是 active branch。分支只是移动 leaf，不删除旧历史。

```mermaid
flowchart LR
    Root["entry A"] --> B["entry B"]
    B --> C["entry C"]
    B --> D["branch D"]
    C --> LeafC["leaf C"]
    D --> LeafD["leaf D"]
    style LeafC fill:#e8f5e9
    style LeafD fill:#fff3e0
```

恢复时：

1. 读取完整 committed 前缀。
2. 建立 `id -> entry` 映射。
3. 从当前 leaf 沿 `parentId` 回溯到 root。
4. 反转成从旧到新的路径。
5. 构建模型可见投影。

这类结构的优点是：

- 追加便宜，旧记录不可变。
- fork 和 branch 不需要复制全部历史。
- 可以保留原始证据用于审计。
- Compaction 只改变后续模型请求的投影，不删除原文。

代价是读取时需要回放和投影，文件会持续增长，后期可能需要 snapshot、分段或 SQLite。

## SQLite：`node:sqlite` 基本用法

当前仓库要求 Node `>=22.19.0`，环境中的 Node 26 已提供 `node:sqlite`。先检查目标运行版本：

```bash
node -e 'const { DatabaseSync } = require("node:sqlite"); console.log(typeof DatabaseSync)'
```

一个最小表：

```js
import { DatabaseSync } from "node:sqlite";
import { mkdir } from "node:fs/promises";

await mkdir("data", { recursive: true });
const db = new DatabaseSync("data/app.db");

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    error TEXT
  ) STRICT;
`);

const insert = db.prepare(`
  INSERT INTO runs (id, status, created_at, updated_at)
  VALUES (?, 'queued', ?, ?)
`);
const now = Date.now();
insert.run("run-1", now, now);

const get = db.prepare("SELECT id, status, created_at FROM runs WHERE id = ?");
console.log(get.get("run-1"));

db.close();
```

`DatabaseSync` 的 API 是同步的。同步不代表 SQLite 一定慢，但会阻塞当前 Node 线程。大量查询和大事务不应直接堵住 HTTP event loop。可以用 Worker 或独立进程执行重任务。

### 参数化查询

永远不要把用户输入拼进 SQL：

```js
// 错误：SQL 注入
db.exec(`SELECT * FROM runs WHERE id = '${userId}'`);

// 正确：参数绑定
db.prepare("SELECT * FROM runs WHERE id = ?").get(userId);
```

### 事务

需要多条语句一起成功或一起失败时，使用事务：

```js
function finishRun(db, runId, event) {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "UPDATE runs SET status = 'done', updated_at = ? WHERE id = ?",
    ).run(Date.now(), runId);
    db.prepare(
      "INSERT INTO events (run_id, seq, payload) VALUES (?, ?, ?)",
    ).run(runId, event.seq, JSON.stringify(event.payload));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
```

`BEGIN IMMEDIATE` 尽早获取写锁，能让并发写冲突更早暴露，而不是在最后 `COMMIT` 时才发现。

### WAL 与并发

WAL（Write-Ahead Logging）允许读事务和写事务更好地并行：

- 一个 writer 写入 WAL。
- 多个 reader 读取已提交快照。
- 定期 checkpoint 把 WAL 内容合并回主数据库。

它不意味着可以无限多进程写同一个逻辑对象。应用仍要定义写入者、锁和幂等策略。Durable 的选择是一个写入者对应一个 storage，不提供跨进程锁；扩展时需要显式设计。

### 迁移

数据库结构会变化。不要直接删除表来“升级”。用版本号记录已应用的迁移：

```js
function migrate(db) {
  const { user_version: version } = db.prepare("PRAGMA user_version").get();

  if (version < 1) {
    db.exec(`
      CREATE TABLE runs (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL
      ) STRICT;
    `);
  }

  if (version < 2) {
    db.exec("ALTER TABLE runs ADD COLUMN updated_at INTEGER");
  }

  db.exec(`PRAGMA user_version = 2`);
}
```

真实迁移需要：

- 在事务中执行。
- 迁移顺序固定，已发布版本不可修改。
- 启动时检查目标版本，不兼容则拒绝启动。
- 部署前备份。
- 让旧进程和新进程在滚动发布期间的 schema 兼容，或安排停机切换。

## JSONL 与 SQLite 选择表

| 问题 | JSONL | SQLite |
|---|---|---|
| 主要操作是追加 | 很适合 | 也可以 |
| 需要复杂查询 | 需要全量回放 | 适合 |
| 人类直接查看 | 很好 | 需要工具 |
| 原子多表更新 | 自己实现提交协议 | 内建事务 |
| 大历史常驻内存 | 容易变成问题 | 可分页查询 |
| 迁移和 schema | 应用自己管理 | 应用自己管理 |
| 多进程并发 | 需要清晰 owner | 有锁，但仍需应用策略 |

Pi 的 SessionManager 使用 JSONL 保存对话树；Durable 同时提供 JSONL 和 SQLite storage。选择取决于数据访问方式，不是“数据库一定更高级”。

### 追加不是事务，最后一行要容错

单次 `write()` 加 `sync()` 只保证这一条尽量落盘；多条记录之间的原子性仍需应用层协议。进程在写入中途崩溃时，JSONL 最后一行可能只有一半，读取器要跳过无法解析的尾行。

SQLite 用参数化查询避免把用户输入拼进 SQL；事务把多步更新变成一个原子操作；WAL 改善读写并发；迁移脚本管理 schema 变化。

## 常见误解

1. “JSONL 每行都合法，所以文件一定完整”。最后一行可能被截断，中间行也可能损坏。
2. “忽略坏行就能恢复”。只有未提交的尾部可以安全忽略；中间损坏可能意味着数据丢失。
3. “WAL 会自动解决所有并发问题”。它改善读写并发，不替你定义业务锁和幂等。
4. “`DatabaseSync` 同步就不会阻塞”。它会阻塞调用它的线程。
5. “迁移就是改 `CREATE TABLE`”。已有数据库不会因为改了建表语句自动更新。
6. “Compaction 会删除旧历史”。Pi 的 compaction 主要改变模型上下文投影。

## 自测与练习

1. 写一个 JSONL 读取器，统计合法行、空行、末尾残行和损坏行。
2. 模拟写入过程中断电：只保留最后一条完整换行之前的内容。
3. 用 `node:sqlite` 实现 run 和 event 两张表，完成一次事务提交。
4. 给 `runs` 加一个索引，让按状态查询走索引。
5. 写出一个从 schema 版本 1 到 2 的迁移，并测试重复启动不会重复加列。
6. 比较“保存整个对话数组”与“追加 entry 树”在分支场景下的代价。

7. JSONL 最后一行被截断时，读取程序应该怎么做？
8. 为什么参数化查询不是“可选项”？

### 参考答案

::: details 第 1 题 · 残行、空行与损坏行统计
不能只靠 `readline` 判断末尾残行，因为它会去掉换行、不告诉你最后一行原本是否有 `\n`。可靠做法是读取全文，记录最后一个 `\n` 的位置，最后一段没有换行的算残行。

```js
const text = await readFile(path, "utf8");
const lastBreak = text.lastIndexOf("\n");
const body = text.slice(0, lastBreak + 1);
for (const line of body.split("\n")) {
  if (line === "") blank++;
  else {
    try { JSON.parse(line); ok++; }
    catch { corrupt++; }
  }
}
const tail = text.slice(lastBreak + 1); // tail 非空即残行
```
:::

::: details 第 2 题 · 截断未提交残行
找到最后一个完整换行并截断，保留其之前的内容：

```js
const text = await readFile(path, "utf8");
const lastBreak = text.lastIndexOf("\n");
if (lastBreak !== -1) {
  await writeFile(path, text.slice(0, lastBreak + 1));
}
```

要点：没有 `\n` 说明整个文件都没提交，应清空或拒绝继续；截断本身也可能崩溃，生产实现先写临时文件再 `rename`，或至少 `file.sync()`。这与恢复器规则一致——末尾无换行的残行视为未提交可安全丢弃，中间损坏必须报错。
:::

::: details 第 3 题 · 两张表的事务提交
用 `DatabaseSync` 建两张表，事件表用 `(run_id, seq)` 做主键保证幂等，再在 `BEGIN IMMEDIATE` 中一次提交：

```js
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("data/app.db");
db.exec(`PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, status TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS events (
    run_id TEXT NOT NULL REFERENCES runs(id),
    seq INTEGER NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (run_id, seq)
  ) STRICT;`);

db.exec("BEGIN IMMEDIATE");
try {
  db.prepare("UPDATE runs SET status = 'done' WHERE id = ?").run("run-1");
  db.prepare("INSERT INTO events (run_id, seq, payload) VALUES (?, ?, ?)")
    .run("run-1", 1, JSON.stringify({ type: "done" }));
  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
}
```

`BEGIN IMMEDIATE` 尽早拿写锁，冲突在开始时就暴露，而不是等到 `COMMIT` 才发现。
:::

::: details 第 4 题 · 按状态查询走索引
```sql
CREATE INDEX IF NOT EXISTS idx_runs_status_created
  ON runs(status, created_at);
```

状态单列区分度低（通常只有 `queued`、`running`、`done`、`failed` 几个值），把 `created_at` 放进同一索引，能让“按状态 + 时间排序”直接走索引，避免回表和额外排序。用 `EXPLAIN QUERY PLAN` 验证，目标输出应出现 `USING INDEX`，而不是 `SCAN runs`。索引也有写成本，不要给每个查询列都建。
:::

::: details 第 5 题 · 版本号驱动的幂等迁移
```js
function migrate(db) {
  const { user_version: version } = db.prepare("PRAGMA user_version").get();
  db.exec("BEGIN IMMEDIATE");
  if (version < 1) {
    db.exec("CREATE TABLE runs (id TEXT PRIMARY KEY, status TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;");
  }
  if (version < 2) {
    db.exec("ALTER TABLE runs ADD COLUMN updated_at INTEGER");
  }
  db.exec("PRAGMA user_version = 2");
  db.exec("COMMIT");
}
```

重复启动时 `user_version` 已是 2，两个分支都跳过，所以不会重复加列。前提是版本号与结构变更在同一事务提交；已发布版本不可修改，否则新旧库结构会分叉。
:::

::: details 第 6 题 · 整数组与追加树的代价
“保存整个对话数组”每次追加都要重写全部内容，代价 O(n)；分支时必须复制整份历史，两份数据各自增长，并发写还容易互相覆盖。

Pi 的追加式 entry 树只写一条带 `id` 和 `parentId` 的记录，分支只是移动 `leafId`，旧记录不可变。代价移到读取端：恢复时要建立 `id -> entry` 映射、从 leaf 沿 `parentId` 回溯到 root、再反转成投影；文件也会持续增长，后期需要 snapshot、分段或改用 SQLite。Compaction 只改变模型投影，不删除原文。
:::


::: details 第 7 题 · 跳过坏尾行，别丢掉前面的历史

把最后一行当作可能不完整：解析失败且位于文件末尾时忽略它，必要时记录告警。不要因为一行坏掉就拒绝整个文件。

这也是追加式日志与数据库的重要差别：没有事务回滚坏行，只能靠读取端容错。

:::

::: details 第 8 题 · 拼接 SQL 就是注入入口

模型或用户输入里含有引号、分号时，字符串拼接会改变 SQL 结构，轻则语法错误，重则删表或绕过权限。

参数化查询把值当数据绑定，不改变语句结构；同时让查询计划更容易复用。

:::


## 下一章

下一章进入 Worker、队列和进程隔离：把阻塞任务和不可信工作从主事件循环中移出去。
