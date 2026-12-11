import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// 检查每个「自测」小节是否都有一一对应的参考答案。
// 题目沿用 `1. ` 编号，答案沿用 `::: details 第 N 题`，两边数量与顺序必须一致。

const guide = resolve(import.meta.dirname, "../docs/guide");
const files = (await readdir(guide)).filter((name) => name.endsWith(".md")).sort();
let failures = 0;
let chapters = 0;
let totalAnswers = 0;

for (const file of files) {
  const text = await readFile(join(guide, file), "utf8");
  const heading = /^## 自测(?:与练习)?$/m.exec(text);
  if (!heading) continue;

  chapters += 1;
  const rest = text.slice(heading.index + heading[0].length);
  const nextHeading = /^## /m.exec(rest);
  const body = nextHeading ? rest.slice(0, nextHeading.index) : rest;

  const questions = [...body.matchAll(/^(\d+)\.\s+\S/gm)].map((m) => Number(m[1]));
  const answers = [...body.matchAll(/^::: details 第 (\d+) 题/gm)].map((m) => Number(m[1]));
  const containers = body.match(/^::: details/gm)?.length ?? 0;
  const closers = body.match(/^:::\s*$/gm)?.length ?? 0;

  if (questions.length === 0) {
    console.error(`${file}: 自测小节没有编号题目`);
    failures += 1;
    continue;
  }

  if (!body.includes("### 参考答案")) {
    console.error(`${file}: 缺少「### 参考答案」`);
    failures += 1;
  }

  if (answers.length !== questions.length) {
    console.error(
      `${file}: 题目 ${questions.length} 道，答案 ${answers.length} 个`
    );
    failures += 1;
  } else if (answers.some((n, i) => n !== questions[i])) {
    console.error(
      `${file}: 答案编号不连续（题目 ${questions.join(",")}；答案 ${answers.join(",")}）`
    );
    failures += 1;
  }

  if (containers !== closers) {
    console.error(
      `${file}: details 容器未闭合（开 ${containers}，闭 ${closers}）`
    );
    failures += 1;
  }

  totalAnswers += answers.length;
}

console.log(
  `checked ${chapters} quiz chapters, ${totalAnswers} answers; failures: ${failures}`
);
if (failures > 0) process.exitCode = 1;
