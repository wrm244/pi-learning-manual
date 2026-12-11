import { access, readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../docs");
const guide = join(root, "guide");
const files = (await readdir(guide)).filter((name) => name.endsWith(".md"));
let failures = 0;

for (const file of files) {
  const fullPath = join(guide, file);
  const text = await readFile(fullPath, "utf8");
  const fences = text.match(/^```/gm)?.length ?? 0;
  if (fences % 2 !== 0) {
    console.error(`${file}: unbalanced code fences`);
    failures += 1;
  }

  for (const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    let target = match[1].trim();
    if (!target || target.startsWith("#") || /^[a-z]+:/i.test(target)) continue;
    target = target.replace(/[?#].*$/, "");
    if (!target.endsWith(".md")) continue;
    try {
      await access(resolve(dirname(fullPath), target));
    } catch {
      console.error(`${file}: missing link ${target}`);
      failures += 1;
    }
  }
}

const index = await readFile(join(root, "index.md"), "utf8");
if (!index.includes("layout: home")) {
  console.error("index.md: missing home layout");
  failures += 1;
}

console.log(`checked ${files.length} files; failures: ${failures}`);
if (failures > 0) process.exitCode = 1;
