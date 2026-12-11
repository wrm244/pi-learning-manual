<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useData, withBase } from "vitepress";

const { theme } = useData();

interface ChapterItem {
  text: string;
  link: string;
}

interface ChapterGroup {
  text: string;
  items: ChapterItem[];
}

interface LastChapter {
  path: string;
  title: string;
}

const last = ref<LastChapter | null>(null);
const filterText = ref("");

onMounted(() => {
  try {
    const raw = localStorage.getItem("pi-manual:last-chapter");
    last.value = raw ? (JSON.parse(raw) as LastChapter) : null;
  } catch {
    last.value = null;
  }
});

function openSearch(query = ""): void {
  const button = document.querySelector<HTMLButtonElement>("#local-search button");
  if (!button) return;
  button.click();
  if (!query) return;

  // VitePress 的输入框用 v-model 绑定，需要原生 setter + input 事件才能同步。
  requestAnimationFrame(() => {
    const input = document.querySelector<HTMLInputElement>("#localsearch-input");
    if (!input) return;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set;
    setter?.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const chapters = computed<ChapterGroup[]>(() => {
  const sidebar = theme.value.sidebar;
  if (!Array.isArray(sidebar)) return [];

  return (sidebar as { text: string; items?: ChapterItem[] }[])
    .map((group) => ({
      text: group.text,
      items: (group.items ?? []).filter(
        (item) => Boolean(item.link) && item.link !== "/"
      )
    }))
    .filter((group) => group.items.length > 0);
});

const chapterCount = computed(() =>
  chapters.value.reduce((total, group) => total + group.items.length, 0)
);

const filteredGroups = computed<ChapterGroup[]>(() => {
  const query = filterText.value.trim().toLowerCase();
  if (!query) return chapters.value;

  return chapters.value
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        `${item.text} ${item.link}`.toLowerCase().includes(query)
      )
    }))
    .filter((group) => group.items.length > 0);
});

// 这四个阶段本身就是一条按顺序展开的路线，编号表示先后，不是装饰。
const phases = [
  {
    step: "01",
    title: "JavaScript 与 TypeScript",
    description: "变量、函数、模块、Promise 和异步代码。",
    range: "03—19",
    link: "/guide/04-js-first-steps"
  },
  {
    step: "02",
    title: "Node.js 与工程化",
    description: "进程、文件、流、HTTP、测试与 monorepo。",
    range: "20—37",
    link: "/guide/20-node-process-event-loop"
  },
  {
    step: "03",
    title: "Agent 运行原理",
    description: "消息、工具调用、上下文与 Session 闭环。",
    range: "39—49",
    link: "/guide/43-agent-loop-trace"
  },
  {
    step: "04",
    title: "Pi 源码与全栈实战",
    description: "核心包，再到工具、扩展、MCP 与完整应用。",
    range: "50—89",
    link: "/guide/52-coding-agent-startup"
  }
];

const routes = [
  {
    title: "从第一行 JavaScript 读到 Agent 源码",
    description: "时间充足、想系统掌握语言、Node、Agent 和 Pi 的读者。",
    sequence: ["03", "04", "05", "06", "10", "20", "30", "35", "40", "50"],
    link: "/guide/00-roadmap"
  },
  {
    title: "先理解一次请求是怎么走完的",
    description: "先建立消息、工具、Session 和 Compaction 的心智模型。",
    sequence: ["05", "39", "40", "41", "43", "47", "48", "54"],
    link: "/guide/40-llm-basics"
  },
  {
    title: "沿着调用链直接读源码",
    description: "从 CLI 入口追到工具与 RPC，不在目录树里随机漫游。",
    sequence: ["05", "52", "54", "44", "57", "61", "88", "89"],
    link: "/guide/86-source-reading-map"
  }
];

const entries = [
  {
    title: "终端与读代码",
    description: "命令、工作目录、stdout 与调用栈",
    link: "/guide/03-terminal-and-reading-code"
  },
  {
    title: "第一次写 JavaScript",
    description: "变量、对象、函数与一个完整小程序",
    link: "/guide/04-js-first-steps"
  },
  {
    title: "Agent Loop",
    description: "模型、工具和事件如何形成循环",
    link: "/guide/43-agent-loop-trace"
  },
  {
    title: "Session 树",
    description: "追加历史、分支与上下文投影",
    link: "/guide/47-session-tree"
  },
  {
    title: "写一个 Extension",
    description: "工具、命令与生命周期钩子",
    link: "/guide/82-pi-extension"
  },
  {
    title: "最小全栈 Agent",
    description: "HTTP、SSE、持久化与取消",
    link: "/guide/84-fullstack-agent"
  }
];

const topics = ["Agent Loop", "Stream", "MCP", "Promise", "扩展"];

const method = [
  { title: "先预测", description: "运行前写下输出、顺序或状态变化。" },
  { title: "再运行", description: "用最小脚本验证，不依赖付费模型。" },
  { title: "读源码", description: "把概念对应到类型、函数和调用点。" },
  { title: "做自测", description: "能讲清边界和失败路径，再进入下一章。" }
];
</script>

<template>
  <main class="home">
    <section class="cover" aria-labelledby="cover-title">
      <div class="cover-inner">
        <div class="cover-copy">
          <p class="cover-kicker">
            Pi Agent 学习手册
            <span>中文版</span>
            <span>从零开始</span>
          </p>

          <h1 id="cover-title">
            读懂 Agent，<br />
            <em>从一次真实请求开始。</em>
          </h1>

          <p class="cover-lede">
            写给 JavaScript 基础薄弱、还没系统用过 Node.js 的读者。先补齐语言与运行时，
            再把消息、工具、Session 和 Context 放回同一条请求链路里理解，最后逐行回到 Pi 源码。
          </p>

          <div class="cover-actions">
            <a class="btn btn-primary" :href="withBase('/guide/00-roadmap')">
              从学习路线开始
            </a>
            <button class="btn btn-quiet" type="button" @click="openSearch()">
              搜索章节
              <kbd>⌘ K</kbd>
            </button>
          </div>

          <div class="search-topics">
            <span>热门搜索</span>
            <button
              v-for="topic in topics"
              :key="topic"
              type="button"
              @click="openSearch(topic)"
            >
              {{ topic }}
            </button>
          </div>

          <a
            v-if="last && last.path"
            class="resume"
            :href="withBase(last.path)"
          >
            <span class="resume-label">上次读到</span>
            <strong>{{ last.title }}</strong>
            <span class="resume-mark" aria-hidden="true">↗</span>
          </a>
        </div>

        <aside class="track" aria-labelledby="track-title">
          <div class="track-head">
            <h2 id="track-title">学习路径</h2>
            <span>{{ chapterCount }} 章 / {{ phases.length }} 阶段</span>
          </div>
          <ol class="track-list">
            <li v-for="phase in phases" :key="phase.step">
              <a :href="withBase(phase.link)">
                <span class="track-dot" aria-hidden="true"></span>
                <span class="track-step">{{ phase.step }}</span>
                <span class="track-body">
                  <strong>{{ phase.title }}</strong>
                  <small>{{ phase.description }}</small>
                </span>
                <span class="track-range">{{ phase.range }}</span>
              </a>
            </li>
          </ol>
          <p class="track-foot">按顺序读，或从任意一站进入。</p>
        </aside>
      </div>
    </section>

    <section class="block" aria-labelledby="route-title">
      <div class="block-inner">
        <header class="block-head">
          <div>
            <p class="block-label">阅读路线</p>
            <h2 id="route-title">从你现在的问题出发</h2>
          </div>
          <p class="block-note">
            三条路线共用同一套章节。路线决定你先读什么，卡住时回到哪里。
          </p>
        </header>

        <ol class="route-list">
          <li v-for="(route, index) in routes" :key="route.link">
            <a :href="withBase(route.link)">
              <span class="route-step">{{ String(index + 1).padStart(2, '0') }}</span>
              <span class="route-body">
                <strong>{{ route.title }}</strong>
                <span class="route-description">{{ route.description }}</span>
                <span class="route-seq">
                  <i v-for="chapter in route.sequence" :key="chapter">{{ chapter }}</i>
                </span>
              </span>
            </a>
          </li>
        </ol>
      </div>
    </section>

    <section class="block block-soft" aria-labelledby="entry-title">
      <div class="block-inner">
        <header class="block-head">
          <div>
            <p class="block-label">快速入口</p>
            <h2 id="entry-title">带着一个目标进入</h2>
          </div>
          <p class="block-note">不必从第一页顺序读。先解决眼前的问题，再回补缺口。</p>
        </header>

        <div class="entry-grid">
          <a v-for="entry in entries" :key="entry.link" :href="withBase(entry.link)">
            <strong>{{ entry.title }}</strong>
            <span>{{ entry.description }}</span>
          </a>
        </div>
      </div>
    </section>

    <section class="block" aria-labelledby="index-title">
      <div class="block-inner">
        <header class="block-head">
          <div>
            <p class="block-label">全部章节</p>
            <h2 id="index-title">{{ chapterCount }} 章目录</h2>
          </div>
          <label class="index-filter">
            <span class="visually-hidden">筛选章节</span>
            <input
              v-model="filterText"
              type="search"
              placeholder="输入关键词筛选章节"
              autocomplete="off"
            />
          </label>
        </header>

        <div v-if="filteredGroups.length" class="index-groups">
          <section v-for="group in filteredGroups" :key="group.text" class="index-group">
            <h3>{{ group.text }}</h3>
            <ol>
              <li v-for="item in group.items" :key="item.link">
                <a :href="withBase(item.link)">{{ item.text }}</a>
              </li>
            </ol>
          </section>
        </div>
        <p v-else class="index-empty">
          没有匹配的章节。换个关键词，或用上方的搜索框查全文。
        </p>
      </div>
    </section>

    <section class="method" aria-labelledby="method-title">
      <div class="block-inner">
        <p class="block-label">阅读方法</p>
        <h2 id="method-title">先预测，再运行，最后回到源码。</h2>
        <ol class="method-list">
          <li v-for="(item, index) in method" :key="item.title">
            <span>{{ String(index + 1).padStart(2, '0') }}</span>
            <div>
              <strong>{{ item.title }}</strong>
              <p>{{ item.description }}</p>
            </div>
          </li>
        </ol>
      </div>
    </section>
  </main>
</template>

<style scoped>
.home {
  --home-ink: var(--ink, #10141a);
  --home-body: var(--body, #22272f);
  --home-muted: var(--muted, #596270);
  --home-faint: var(--faint, #868e9b);
  --home-paper: var(--paper, #f6f7f9);
  --home-surface: var(--surface, #eceff3);
  --home-raised: var(--raised, #ffffff);
  --home-line: var(--line, rgb(16 20 26 / 10%));
  --home-line-strong: var(--line-strong, rgb(16 20 26 / 20%));
  --home-pen: var(--pen, #2448d8);
  --home-pen-deep: var(--pen-deep, #1a36ab);
  --home-pen-soft: var(--pen-soft, rgb(36 72 216 / 8%));
  --home-marker: var(--marker, #ffdd55);
  --home-marker-wash: var(--marker-wash, rgb(255 221 85 / 22%));
  --home-radius: var(--radius, 10px);
  --home-font: var(--font-sans, system-ui, "PingFang SC", sans-serif);
  --home-mono: var(--font-mono, ui-monospace, Menlo, monospace);

  background: var(--home-paper);
  color: var(--home-body);
  font-family: var(--home-font);
}

.dark .home {
  --home-ink: var(--ink, #f1f3f6);
  --home-body: var(--body, #cdd3dc);
  --home-muted: var(--muted, #98a1ae);
  --home-faint: var(--faint, #6b7482);
}

.home ::selection {
  background: var(--home-marker);
  color: var(--home-ink);
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.block-inner,
.cover-inner {
  width: min(1180px, calc(100% - 64px));
  margin-inline: auto;
}

/* ---- 封面 -------------------------------------------------------------- */
.cover {
  border-bottom: 1px solid var(--home-line-strong);
}

.cover-inner {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(340px, 0.75fr);
  gap: clamp(40px, 6vw, 88px);
  align-items: center;
  padding-block: clamp(72px, 8vw, 108px) clamp(64px, 7vw, 92px);
}

.cover-copy {
  max-width: 680px;
}

.cover-kicker {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  margin: 0 0 30px;
  color: var(--home-muted);
  font-size: 0.82rem;
  font-weight: 600;
}

.cover-kicker::before {
  width: 9px;
  height: 9px;
  border-radius: 2px;
  background: var(--home-pen);
  content: "";
}

.cover-kicker span {
  padding-left: 12px;
  border-left: 1px solid var(--home-line-strong);
  color: var(--home-faint);
  font-weight: 400;
}

.cover h1 {
  margin: 0;
  color: var(--home-ink);
  font-size: clamp(2.4rem, 4.2vw, 3.6rem);
  font-weight: 720;
  letter-spacing: -0.045em;
  line-height: 1.16;
  
}

.cover h1 em {
  background: linear-gradient(transparent 68%, var(--home-marker-wash) 68%);
  box-decoration-break: clone;
  font-style: normal;
  white-space: nowrap;
  -webkit-box-decoration-break: clone;
}

.cover-lede {
  max-width: 36em;
  margin: 30px 0 0;
  color: var(--home-muted);
  font-size: 1.02rem;
  line-height: 1.9;
  text-wrap: pretty;
}

.cover-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 34px;
}

.btn {
  display: inline-flex;
  gap: 14px;
  align-items: center;
  min-height: 50px;
  padding: 0 20px;
  border: 1px solid var(--home-pen);
  border-radius: var(--home-radius);
  font: inherit;
  font-size: 0.92rem;
  font-weight: 650;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 160ms ease, color 160ms ease, border-color 160ms ease;
}

.btn-primary {
  background: var(--home-pen);
  color: #fff;
}

.btn-primary:hover {
  border-color: var(--home-pen-deep);
  background: var(--home-pen-deep);
}

.btn-quiet {
  background: transparent;
  color: var(--home-pen);
}

.btn-quiet:hover {
  background: var(--home-pen-soft);
}

.btn kbd {
  padding: 3px 6px;
  border: 1px solid currentcolor;
  border-radius: 4px;
  font-family: var(--home-mono);
  font-size: 0.7rem;
  font-weight: 400;
  opacity: 0.75;
}

.search-topics {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 18px;
  color: var(--home-faint);
  font-size: 0.76rem;
}

.search-topics button {
  padding: 4px 10px;
  border: 1px solid var(--home-line-strong);
  border-radius: 999px;
  background: transparent;
  color: var(--home-muted);
  font: inherit;
  font-size: 0.76rem;
  cursor: pointer;
  transition: color 150ms ease, border-color 150ms ease, background-color 150ms ease;
}

.search-topics button:hover {
  border-color: var(--home-pen);
  background: var(--home-pen-soft);
  color: var(--home-pen);
}

.resume {
  position: relative;
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 2px 16px;
  align-items: center;
  max-width: 460px;
  margin-top: 34px;
  padding: 14px 18px 14px 20px;
  border: 1px solid var(--home-line);
  border-radius: var(--home-radius);
  background: var(--home-raised);
  color: var(--home-body);
  text-decoration: none;
}

.resume::before {
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: 0;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--home-marker);
  content: "";
}

.resume-label {
  grid-column: 1;
  color: var(--home-faint);
  font-size: 0.72rem;
}

.resume strong {
  grid-column: 1;
  color: var(--home-ink);
  font-size: 0.94rem;
  font-weight: 650;
}

.resume-mark {
  grid-column: 2;
  grid-row: 1 / span 2;
  color: var(--home-pen);
  font-size: 1.1rem;
}

.resume:hover {
  border-color: var(--home-pen);
}

/* ---- 学习路径：这一页的主动作 ------------------------------------------ */
.track {
  padding: 26px 28px 22px;
  border: 1px solid var(--home-line-strong);
  border-radius: var(--home-radius);
  background: var(--home-raised);
}

.track-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--home-line);
}

.track-head h2 {
  margin: 0;
  color: var(--home-ink);
  font-size: 1rem;
  font-weight: 650;
}

.track-head span {
  color: var(--home-faint);
  font-family: var(--home-mono);
  font-size: 0.7rem;
}

.track-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.track-list li {
  position: relative;
}

.track-list li:not(:last-child)::before {
  position: absolute;
  top: 38px;
  bottom: -10px;
  left: 4px;
  width: 1px;
  background: var(--home-line-strong);
  content: "";
}

.track-list a {
  display: grid;
  grid-template-columns: 10px 26px minmax(0, 1fr) auto;
  gap: 12px;
  align-items: start;
  padding: 18px 8px 18px 0;
  color: inherit;
  text-decoration: none;
  border-radius: 6px;
  transition: background-color 160ms ease, padding-left 160ms ease;
}

.track-list a:hover {
  padding-left: 8px;
  background: var(--home-pen-soft);
}

.track-dot {
  width: 9px;
  height: 9px;
  margin-top: 6px;
  border: 2px solid var(--home-pen);
  border-radius: 50%;
  background: var(--home-raised);
}

.track-list li:first-child .track-dot {
  background: var(--home-pen);
}

.track-step {
  padding-top: 2px;
  color: var(--home-pen);
  font-family: var(--home-mono);
  font-size: 0.68rem;
}

.track-body strong {
  display: block;
  color: var(--home-ink);
  font-size: 0.95rem;
  font-weight: 650;
  line-height: 1.45;
}

.track-body small {
  display: block;
  margin-top: 5px;
  color: var(--home-muted);
  font-size: 0.78rem;
  line-height: 1.6;
}

.track-range {
  padding-top: 3px;
  color: var(--home-faint);
  font-family: var(--home-mono);
  font-size: 0.66rem;
  white-space: nowrap;
}

.track-foot {
  margin: 6px 0 0;
  padding-top: 16px;
  border-top: 1px solid var(--home-line);
  color: var(--home-faint);
  font-size: 0.76rem;
}

/* ---- 通用区块 ---------------------------------------------------------- */
.block {
  padding-block: clamp(72px, 8vw, 104px);
}

.block-soft {
  border-top: 1px solid var(--home-line);
  border-bottom: 1px solid var(--home-line);
  background: var(--home-surface);
}

.block-head {
  display: flex;
  gap: 40px;
  align-items: end;
  justify-content: space-between;
  margin-bottom: 44px;
}

.block-label {
  margin: 0 0 12px;
  color: var(--home-pen);
  font-size: 0.78rem;
  font-weight: 650;
}

.block-head h2,
.method h2 {
  margin: 0;
  color: var(--home-ink);
  font-size: clamp(1.7rem, 3.2vw, 2.5rem);
  font-weight: 700;
  letter-spacing: -0.035em;
  line-height: 1.25;
  text-wrap: balance;
}

.block-note {
  max-width: 34em;
  margin: 0 0 2px;
  color: var(--home-muted);
  font-size: 0.88rem;
  line-height: 1.8;
}

/* ---- 路线 -------------------------------------------------------------- */
.route-list {
  margin: 0;
  padding: 0;
  border-top: 1px solid var(--home-line-strong);
  list-style: none;
}

.route-list li {
  border-bottom: 1px solid var(--home-line-strong);
}

.route-list a {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  gap: 18px;
  padding: 26px 12px 28px 0;
  color: inherit;
  text-decoration: none;
  border-radius: 6px;
  transition: background-color 160ms ease, padding-left 160ms ease;
}

.route-list a:hover {
  padding-left: 12px;
  background: var(--home-raised);
}

.route-step {
  padding-top: 3px;
  color: var(--home-pen);
  font-family: var(--home-mono);
  font-size: 0.7rem;
}

.route-body strong {
  display: block;
  color: var(--home-ink);
  font-size: clamp(1.15rem, 2vw, 1.45rem);
  font-weight: 650;
  line-height: 1.4;
}

.route-description {
  display: block;
  margin-top: 8px;
  color: var(--home-muted);
  font-size: 0.86rem;
  line-height: 1.75;
}

.route-seq {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 16px;
}

.route-seq i {
  min-width: 28px;
  padding: 3px 6px;
  border: 1px solid var(--home-line-strong);
  border-radius: 4px;
  color: var(--home-faint);
  font-family: var(--home-mono);
  font-size: 0.66rem;
  font-style: normal;
  text-align: center;
}

/* ---- 快速入口 ---------------------------------------------------------- */
.entry-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.entry-grid a {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 124px;
  padding: 20px;
  border: 1px solid var(--home-line-strong);
  border-radius: var(--home-radius);
  background: var(--home-raised);
  color: inherit;
  text-decoration: none;
  transition: border-color 160ms ease, transform 160ms ease;
}

.entry-grid a:hover {
  border-color: var(--home-pen);
  transform: translateY(-2px);
}

.entry-grid strong {
  color: var(--home-ink);
  font-size: 1rem;
  font-weight: 650;
}

.entry-grid span {
  color: var(--home-muted);
  font-size: 0.8rem;
  line-height: 1.65;
}

/* ---- 全部章节 ---------------------------------------------------------- */
.index-filter input {
  width: min(320px, 100%);
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--home-line-strong);
  border-radius: var(--home-radius);
  background: var(--home-raised);
  color: var(--home-body);
  font: inherit;
  font-size: 0.88rem;
}

.index-filter input:focus-visible {
  border-color: var(--home-pen);
  outline: 2px solid var(--home-pen-soft);
}

.index-filter input::placeholder {
  color: var(--home-faint);
}

.index-groups {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 28px 40px;
}

.index-group h3 {
  margin: 0 0 10px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--home-line-strong);
  color: var(--home-pen-deep);
  font-size: 0.92rem;
  font-weight: 650;
}

.index-group ol {
  margin: 0;
  padding: 0;
  list-style: none;
}

.index-group a {
  display: block;
  padding: 5px 0;
  color: var(--home-body);
  font-size: 0.87rem;
  line-height: 1.5;
  text-decoration: none;
}

.index-group a:hover,
.index-group a:focus-visible {
  color: var(--home-pen);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.index-empty {
  margin: 0;
  padding: 32px;
  border: 1px dashed var(--home-line-strong);
  border-radius: var(--home-radius);
  color: var(--home-muted);
  font-size: 0.9rem;
  text-align: center;
}

/* ---- 阅读方法 ---------------------------------------------------------- */
.method {
  padding-block: 0 clamp(72px, 8vw, 104px);
}

.method .block-label {
  margin-bottom: 12px;
}

.method h2 {
  max-width: 32em;
}

.method-list {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 24px;
  margin: 42px 0 0;
  padding: 24px 0 0;
  border-top: 2px solid var(--home-ink);
  list-style: none;
}

.method-list li {
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}

.method-list > li > span {
  padding-top: 2px;
  color: var(--home-pen);
  font-family: var(--home-mono);
  font-size: 0.7rem;
}

.method-list strong {
  display: block;
  color: var(--home-ink);
  font-size: 0.95rem;
  font-weight: 650;
}

.method-list p {
  margin: 6px 0 0;
  color: var(--home-muted);
  font-size: 0.8rem;
  line-height: 1.7;
}

/* ---- 焦点与响应式 ------------------------------------------------------ */
.home a:focus-visible,
.home button:focus-visible {
  outline: 2px solid var(--home-pen);
  outline-offset: 3px;
}

@media (max-width: 1080px) {
  .cover-inner {
    grid-template-columns: minmax(0, 1fr) minmax(320px, 0.8fr);
    gap: 44px;
  }

  .index-groups {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .method-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 28px;
  }
}

@media (max-width: 900px) {
  .cover-inner {
    grid-template-columns: 1fr;
    gap: 46px;
  }

  .track {
    max-width: 720px;
  }

  .block-head {
    display: block;
  }

  .block-note {
    margin-top: 16px;
  }

  .entry-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .block-inner,
  .cover-inner {
    width: calc(100% - 36px);
  }

  .cover-inner {
    padding-block: 52px 60px;
  }

  .cover h1 {
    font-size: min(2.3rem, calc((100vw - 90px) / 9.6));
  }


  .cover-lede {
    font-size: 0.95rem;
  }

  .cover-actions {
    display: grid;
    grid-template-columns: 1fr;
  }

  .btn {
    width: 100%;
    justify-content: center;
  }

  .track {
    padding: 20px 18px 18px;
  }

  .track-list a {
    grid-template-columns: 10px 24px minmax(0, 1fr);
    gap: 10px;
  }

  .track-range {
    grid-column: 3;
    padding-top: 2px;
  }

  .entry-grid,
  .index-groups,
  .method-list {
    grid-template-columns: 1fr;
  }

  .index-filter input {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .btn,
  .search-topics button,
  .track-list a,
  .route-list a,
  .entry-grid a {
    transition: none;
  }

  .entry-grid a:hover {
    transform: none;
  }
}
</style>
