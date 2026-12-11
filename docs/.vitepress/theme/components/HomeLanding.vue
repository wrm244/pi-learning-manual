<script setup lang="ts">
import { computed } from "vue";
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

const chapters = computed<ChapterGroup[]>(() => {
  const sidebar = theme.value.sidebar;

  if (!Array.isArray(sidebar)) {
    return [];
  }

  return (sidebar as { text: string; items?: ChapterItem[] }[])
    .map((group) => ({
      text: group.text,
      // 「手册首页」不是章节，不放进目录
      items: (group.items ?? []).filter((item) => Boolean(item.link) && item.link !== "/")
    }))
    .filter((group) => group.items.length > 0);
});

const chapterCount = computed(() =>
  chapters.value.reduce((total, group) => total + group.items.length, 0)
);

const phases = [
  {
    number: "01",
    label: "语言",
    title: "JavaScript 与 TypeScript",
    description: "先能读懂变量、函数、模块、Promise 和异步代码。",
    range: "03—19",
    link: "/guide/04-js-first-steps"
  },
  {
    number: "02",
    label: "进程",
    title: "Node.js 与工程化",
    description: "进入进程、文件、流、HTTP、测试和 monorepo。",
    range: "20—34",
    link: "/guide/20-node-process-event-loop"
  },
  {
    number: "03",
    label: "循环",
    title: "Agent 运行原理",
    description: "沿着消息、工具调用、上下文和 Session 建立闭环。",
    range: "39—49",
    link: "/guide/43-agent-loop-trace"
  },
  {
    number: "04",
    label: "源码",
    title: "Pi 与全栈实战",
    description: "读核心包，再写工具、扩展、MCP 与完整应用。",
    range: "50—89",
    link: "/guide/52-coding-agent-startup"
  }
];

const routes = [
  {
    number: "01",
    label: "完整路线",
    title: "从第一行 JavaScript 读到 Agent 源码",
    description: "适合时间充足、想系统掌握语言、Node、Agent 和 Pi 的读者。",
    sequence: ["03", "04", "05", "06", "10", "20", "30", "35", "40", "50"],
    link: "/guide/00-roadmap"
  },
  {
    number: "02",
    label: "先理解 Agent",
    title: "沿着一次请求，把循环与状态拆开",
    description: "先建立消息、工具调用、Session 和 Compaction 的心智模型。",
    sequence: ["05", "39", "40", "41", "43", "47", "48", "54"],
    link: "/guide/40-llm-basics"
  },
  {
    number: "03",
    label: "直接读源码",
    title: "从 CLI 入口追到工具与 RPC",
    description: "按调用链阅读真实包，不在目录树里随机漫游。",
    sequence: ["05", "52", "54", "44", "57", "61", "88", "89"],
    link: "/guide/86-source-reading-map"
  }
];

const entries = [
  {
    number: "01",
    title: "终端与读代码",
    description: "命令、工作目录、stdout 与调用栈",
    link: "/guide/03-terminal-and-reading-code"
  },
  {
    number: "02",
    title: "第一次写 JavaScript",
    description: "变量、对象、函数与一个完整小程序",
    link: "/guide/04-js-first-steps"
  },
  {
    number: "03",
    title: "Agent Loop",
    description: "模型、工具和事件如何形成循环",
    link: "/guide/43-agent-loop-trace"
  },
  {
    number: "04",
    title: "Session 树",
    description: "追加历史、分支与上下文投影",
    link: "/guide/47-session-tree"
  },
  {
    number: "05",
    title: "写一个 Extension",
    description: "工具、命令与生命周期钩子",
    link: "/guide/82-pi-extension"
  },
  {
    number: "06",
    title: "最小全栈 Agent",
    description: "HTTP、SSE、持久化与取消",
    link: "/guide/84-fullstack-agent"
  }
];

const events = [
  {
    index: "01",
    code: "session.prompt()",
    description: "用户输入进入 AgentSession"
  },
  {
    index: "02",
    code: "buildSessionContext()",
    description: "系统提示、历史与工具装入请求"
  },
  {
    index: "03",
    code: "provider.stream()",
    description: "文本、thinking、toolCall 到达"
  },
  {
    index: "04",
    code: "tool.execute()",
    description: "结果写回消息，进入下一轮"
  },
  {
    index: "05",
    code: "agent_settled",
    description: "重试、压缩和队列全部结束"
  }
];

const method = [
  { title: "先预测", description: "运行前写下输出、顺序或状态变化。" },
  { title: "再运行", description: "用最小脚本验证，不依赖付费模型。" },
  { title: "读源码", description: "把概念对应到类型、函数和调用点。" },
  { title: "做自测", description: "能讲清边界和失败路径，再进入下一章。" }
];
</script>

<template>
  <main class="manual-home">
    <section class="hero">
      <div class="hero-inner">
        <div class="hero-copy">
          <p class="eyebrow">
            <span class="eyebrow-mark" aria-hidden="true"></span>
            Pi source manual / 中文学习手册
          </p>
          <h1>
            <span class="title-primary">读懂 Agent，</span>
            <span class="title-secondary">从一次真实请求开始。</span>
          </h1>
          <p class="lede">
            写给 JavaScript 基础薄弱、还没系统用过 Node.js 的读者。
            先补齐语言与运行时，再把消息、工具、Session 和 Context
            放回同一条请求链路里理解，最后逐行回到 Pi 源码。
          </p>
          <div class="hero-actions">
            <a class="action action-primary" :href="withBase('/guide/00-roadmap')">
              打开学习路线
            </a>
            <a class="action action-secondary" :href="withBase('/guide/01-project-map')">
              先看仓库地图
            </a>
          </div>
          <ul class="facts" aria-label="手册规模">
            <li><strong>90</strong><span>章</span></li>
            <li><strong>260</strong><span>张图</span></li>
            <li><strong>3</strong><span>条路线</span></li>
            <li><strong>0</strong><span>付费依赖</span></li>
          </ul>
        </div>

        <figure class="run-sheet" aria-labelledby="run-sheet-title">
          <figcaption class="run-head">
            <span id="run-sheet-title" class="run-title">run / 001</span>
            <span class="run-file">agent-loop.ts</span>
          </figcaption>
          <div class="run-meta">
            <span class="run-live"><i aria-hidden="true"></i>event stream</span>
            <span>user → provider → tool</span>
          </div>
          <ol class="run-list">
            <li v-for="event in events" :key="event.index">
              <span class="run-index">{{ event.index }}</span>
              <div>
                <code>{{ event.code }}</code>
                <p>{{ event.description }}</p>
              </div>
            </li>
          </ol>
          <p class="run-note">
            执行顺序示意。真实事件名和边界条件对应
            <a :href="withBase('/guide/43-agent-loop-trace')">第 43 章</a>。
          </p>
        </figure>
      </div>

      <div class="hero-band" aria-hidden="true">
        <span>JavaScript</span>
        <span>Node.js</span>
        <span>Agent loop</span>
        <span>Pi source</span>
      </div>
    </section>

    <section class="phase-section" aria-labelledby="phase-title">
      <div class="section-inner">
        <header class="section-head">
          <div>
            <p class="section-label">学习地图</p>
            <h2 id="phase-title">四个阶段，一条主线</h2>
          </div>
          <p class="section-note">
            不要求一次学完。先找到你现在缺的那一层，再沿章节编号往下读。
          </p>
        </header>

        <ol class="phase-list">
          <li v-for="phase in phases" :key="phase.number">
            <a :href="withBase(phase.link)">
              <span class="phase-number">{{ phase.number }}</span>
              <span class="phase-label">{{ phase.label }}</span>
              <strong>{{ phase.title }}</strong>
              <p>{{ phase.description }}</p>
              <span class="phase-range">章节 {{ phase.range }}</span>
            </a>
          </li>
        </ol>
      </div>
    </section>

    <section class="route-section" aria-labelledby="route-title">
      <div class="section-inner route-layout">
        <header class="route-intro">
          <p class="section-label">阅读路线</p>
          <h2 id="route-title">从你现在的<br />问题出发</h2>
          <p>
            三条路线共用同一套章节。路线不是目录的替代品，
            而是决定你先读什么、卡住时回到哪里。
          </p>
        </header>

        <ol class="route-list">
          <li v-for="route in routes" :key="route.number">
            <a :href="withBase(route.link)">
              <span class="route-number">{{ route.number }}</span>
              <div class="route-copy">
                <span class="route-label">{{ route.label }}</span>
                <strong>{{ route.title }}</strong>
                <p>{{ route.description }}</p>
                <span class="route-seq">
                  <i v-for="chapter in route.sequence" :key="chapter">{{ chapter }}</i>
                </span>
              </div>
            </a>
          </li>
        </ol>
      </div>
    </section>

    <section class="inside-section" aria-labelledby="inside-title">
      <div class="section-inner inside-layout">
        <div class="inside-copy">
          <p class="section-label">阅读方法</p>
          <h2 id="inside-title">
            先预测。<br />
            再运行。<br />
            最后回到源码。
          </h2>
          <p class="inside-lede">
            每章都从一个可观察的问题开始：一段输出、一个错误，
            或一条执行轨迹。看懂现象之后，再找它对应的类型、函数和文件。
          </p>
          <p class="inside-note">
            你会反复经过这条链路：
          </p>
          <div class="package-chain" aria-label="Pi 的主要调用层次">
            <span>pi-ai</span>
            <i aria-hidden="true">→</i>
            <span>pi-agent</span>
            <i aria-hidden="true">→</i>
            <span>coding-agent</span>
            <i aria-hidden="true">→</i>
            <span>tui / mcp / codemode</span>
          </div>
        </div>

        <ol class="method-list">
          <li v-for="(item, index) in method" :key="item.title">
            <span>{{ String(index + 1).padStart(2, "0") }}</span>
            <div>
              <strong>{{ item.title }}</strong>
              <p>{{ item.description }}</p>
            </div>
          </li>
        </ol>
      </div>
    </section>

    <section class="entry-section" aria-labelledby="entry-title">
      <div class="section-inner">
        <header class="section-head entry-head">
          <div>
            <p class="section-label">快速入口</p>
            <h2 id="entry-title">带着一个目标进入</h2>
          </div>
          <p class="section-note">
            不必从第一页按顺序读。先解决眼前的问题，再回补缺口。
          </p>
        </header>

        <div class="entry-grid">
          <a
            v-for="entry in entries"
            :key="entry.link"
            :href="withBase(entry.link)"
          >
            <span class="entry-number">{{ entry.number }}</span>
            <span class="entry-copy">
              <strong>{{ entry.title }}</strong>
              <span>{{ entry.description }}</span>
            </span>
          </a>
        </div>
      </div>
    </section>

    <section class="index-section" aria-labelledby="index-title">
      <div class="section-inner">
        <header class="section-head entry-head">
          <div>
            <p class="section-label">全部章节</p>
            <h2 id="index-title">{{ chapterCount }} 章目录</h2>
          </div>
          <p class="section-note">
            手机上也可以直接展开这里；进入任意一章后，用页面左上角的「目录」
            或右上角的菜单继续跳转。
          </p>
        </header>

        <div class="index-groups">
          <section
            v-for="group in chapters"
            :key="group.text"
            class="index-group"
          >
            <h3>{{ group.text }}</h3>
            <ol>
              <li v-for="item in group.items" :key="item.link">
                <a :href="withBase(item.link)">{{ item.text }}</a>
              </li>
            </ol>
          </section>
        </div>
      </div>
    </section>

    <section class="start-section" aria-labelledby="start-title">
      <div class="section-inner start-layout">
        <div>
          <p class="section-label">从这里开始</p>
          <h2 id="start-title">00 → 01 → 03 → 04 → 05 → 10</h2>
          <p>
            第一次读，先完成路线、仓库地图、终端基础和 JavaScript 起步，
            再进入运行时与 Agent 原理。
          </p>
        </div>
        <a :href="withBase('/guide/00-roadmap')">
          打开第 00 章
        </a>
      </div>
    </section>
  </main>
</template>

<style scoped>
.manual-home {
  --paper: #f2f3ee;
  --paper-raised: #f8f9f5;
  --ink: #11151c;
  --text: #252b35;
  --muted: #626b78;
  --line: rgb(17 21 28 / 14%);
  --line-strong: rgb(17 21 28 / 28%);
  --accent: #e7492e;
  --accent-text: #b93620;
  --accent-solid: #c23a24;
  --on-accent: #fff;
  --blue: #1c49d8;
  --panel: #121822;
  --panel-text: #f1f2eb;
  --panel-muted: #9ca6b6;
  --panel-line: rgb(241 242 235 / 15%);
  --font-display: "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif;
  --font-body: "Avenir Next", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  --font-mono: "SFMono-Regular", "Cascadia Code", "Roboto Mono", Menlo, monospace;
  background: var(--paper);
  color: var(--text);
  font-family: var(--font-body);
}

.dark .manual-home {
  --paper: #090d14;
  --paper-raised: #0d121b;
  --ink: #f2f1e8;
  --text: #d9dde6;
  --muted: #9099a9;
  --line: rgb(242 241 232 / 13%);
  --line-strong: rgb(242 241 232 / 26%);
  --accent: #ff7255;
  --accent-text: #ff9a82;
  --accent-solid: #ff8a70;
  --on-accent: #11151c;
  --blue: #91a9ff;
  --panel: #111722;
  --panel-text: #f2f1e8;
  --panel-muted: #a0aaba;
  --panel-line: rgb(242 241 232 / 14%);
}

.manual-home ::selection {
  background: var(--accent-solid);
  color: var(--on-accent);
}

.section-inner {
  width: min(1240px, calc(100% - 56px));
  margin-inline: auto;
}

.hero {
  position: relative;
  overflow: hidden;
  border-bottom: 1px solid var(--line-strong);
}

.hero::before {
  position: absolute;
  inset: 0;
  z-index: 0;
  background-image:
    linear-gradient(to right, var(--line) 1px, transparent 1px),
    linear-gradient(to bottom, var(--line) 1px, transparent 1px);
  background-size: 64px 64px;
  mask-image: linear-gradient(to bottom, rgb(0 0 0 / 32%), transparent 78%);
  content: "";
  pointer-events: none;
}

.hero-inner {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(380px, 0.72fr);
  gap: clamp(48px, 7vw, 112px);
  align-items: center;
  width: min(1240px, calc(100% - 56px));
  margin-inline: auto;
  padding-block: clamp(68px, 8vw, 116px) clamp(62px, 7vw, 94px);
}

.hero-copy {
  max-width: 760px;
  animation: rise-in 720ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.eyebrow,
.section-label,
.route-label,
.phase-label {
  font-family: var(--font-mono);
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.eyebrow {
  display: flex;
  gap: 10px;
  align-items: center;
  margin: 0;
  color: var(--muted);
}

.eyebrow-mark {
  width: 22px;
  height: 2px;
  background: var(--accent);
}

.hero h1 {
  margin: 26px 0 30px;
  font-family: var(--font-display);
  font-weight: 800;
  letter-spacing: -0.075em;
  text-wrap: balance;
}

.title-primary,
.title-secondary {
  display: block;
}

.title-primary {
  color: var(--ink);
  font-size: clamp(3.1rem, 6.4vw, 6.1rem);
  line-height: 0.98;
}

.title-secondary {
  position: relative;
  margin-top: 0.26em;
  padding-top: 0.32em;
  color: var(--ink);
  font-size: clamp(2rem, 4.1vw, 3.8rem);
  line-height: 1.08;
  letter-spacing: -0.055em;
}

.title-secondary::before {
  position: absolute;
  top: 0;
  left: 0;
  width: 52px;
  height: 3px;
  background: var(--accent);
  content: "";
}

.lede {
  max-width: 650px;
  margin: 0;
  color: var(--muted);
  font-size: clamp(1rem, 1.3vw, 1.08rem);
  line-height: 1.9;
  text-wrap: pretty;
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 32px;
}

.action {
  display: inline-flex;
  gap: 26px;
  align-items: center;
  justify-content: space-between;
  min-height: 48px;
  padding: 0 18px;
  border: 1px solid var(--ink);
  border-radius: 2px;
  font-size: 0.92rem;
  font-weight: 650;
  text-decoration: none;
  transition:
    background-color 160ms ease,
    color 160ms ease,
    border-color 160ms ease;
}

.action-primary {
  background: var(--ink);
  color: var(--paper);
}

.action-primary:hover {
  border-color: var(--accent-solid);
  background: var(--accent-solid);
  color: var(--on-accent);
}

.action-secondary {
  background: transparent;
  color: var(--ink);
}

.action-secondary:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.facts {
  display: flex;
  flex-wrap: wrap;
  gap: 0;
  margin: 38px 0 0;
  padding: 18px 0 0;
  border-top: 1px solid var(--line-strong);
  list-style: none;
}

.facts li {
  display: flex;
  gap: 7px;
  align-items: baseline;
  margin-right: 28px;
  padding-right: 28px;
  border-right: 1px solid var(--line);
  color: var(--muted);
  font-size: 0.75rem;
}

.facts li:last-child {
  margin-right: 0;
  padding-right: 0;
  border-right: 0;
}

.facts strong {
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 1rem;
  font-weight: 700;
}

.run-sheet {
  position: relative;
  z-index: 1;
  align-self: center;
  margin: 0;
  border: 1px solid var(--panel-line);
  background: var(--panel);
  color: var(--panel-text);
  box-shadow: 18px 18px 0 rgb(28 73 216 / 12%);
  animation: rise-in 820ms 120ms cubic-bezier(0.22, 1, 0.36, 1) both;
  transform: rotate(-0.5deg);
}

.dark .run-sheet {
  box-shadow: 18px 18px 0 rgb(255 114 85 / 10%);
}

.run-head,
.run-meta,
.run-note {
  font-family: var(--font-mono);
}

.run-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 46px;
  padding: 0 18px;
  border-bottom: 1px solid var(--panel-line);
  font-size: 0.7rem;
}

.run-title {
  color: var(--panel-text);
}

.run-file {
  color: var(--panel-muted);
}

.run-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  color: var(--panel-muted);
  font-size: 0.66rem;
}

.run-live {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  color: var(--panel-text);
}

.run-live i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 4px rgb(231 73 46 / 14%);
}

.run-list {
  margin: 0;
  padding: 0 18px;
  list-style: none;
}

.run-list li {
  position: relative;
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr);
  gap: 12px;
  padding: 15px 0 16px;
  border-top: 1px solid var(--panel-line);
}

.run-list li::before {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 35px;
  width: 1px;
  background: var(--panel-line);
  content: "";
}

.run-index {
  position: relative;
  z-index: 1;
  padding-top: 2px;
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 0.62rem;
}

.run-list code {
  padding: 0;
  background: transparent;
  color: var(--panel-text);
  font-family: var(--font-mono);
  font-size: 0.82rem;
  font-weight: 600;
}

.run-list p {
  margin: 5px 0 0;
  color: var(--panel-muted);
  font-size: 0.76rem;
  line-height: 1.55;
}

.run-note {
  margin: 0;
  padding: 14px 18px 16px;
  border-top: 1px solid var(--panel-line);
  color: var(--panel-muted);
  font-size: 0.66rem;
  line-height: 1.7;
}

.run-note a {
  color: var(--panel-text);
  text-decoration-color: var(--accent);
  text-underline-offset: 3px;
}

.hero-band {
  position: relative;
  z-index: 1;
  display: flex;
  justify-content: space-between;
  width: min(1240px, calc(100% - 56px));
  margin-inline: auto;
  padding: 14px 0 16px;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: 0.66rem;
}

.hero-band span::before {
  margin-right: 9px;
  color: var(--accent);
  content: "+";
}

.phase-section {
  padding-block: clamp(74px, 8vw, 112px) clamp(60px, 7vw, 92px);
}

.section-head {
  display: flex;
  gap: 40px;
  align-items: end;
  justify-content: space-between;
}

.section-label {
  margin: 0 0 13px;
  color: var(--accent-text);
}

.section-head h2,
.route-intro h2,
.inside-copy h2,
.start-layout h2 {
  margin: 0;
  color: var(--ink);
  font-family: var(--font-display);
  font-size: clamp(2rem, 4vw, 3.8rem);
  font-weight: 760;
  line-height: 1.08;
  letter-spacing: -0.06em;
  text-wrap: balance;
}

.section-note {
  max-width: 420px;
  margin: 0 0 4px;
  color: var(--muted);
  font-size: 0.88rem;
  line-height: 1.75;
  text-wrap: pretty;
}

.phase-list {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 52px 0 0;
  padding: 0;
  border-top: 1px solid var(--line-strong);
  list-style: none;
}

.phase-list li {
  border-right: 1px solid var(--line);
}

.phase-list li:last-child {
  border-right: 0;
}

.phase-list a {
  position: relative;
  display: block;
  min-height: 250px;
  padding: 22px 24px 20px 0;
  color: inherit;
  text-decoration: none;
  transition:
    background-color 180ms ease,
    padding-left 180ms ease;
}

.phase-list li:not(:first-child) a {
  padding-left: 24px;
}

.phase-list a::before {
  position: absolute;
  top: -4px;
  left: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--paper);
  box-shadow: inset 0 0 0 1px var(--line-strong);
  content: "";
}

.phase-list li:not(:first-child) a::before {
  left: 24px;
}

.phase-list a:hover {
  background: var(--paper-raised);
}

.phase-number,
.phase-label,
.phase-list strong,
.phase-list p,
.phase-range {
  display: block;
}

.phase-number {
  color: var(--accent-text);
  font-family: var(--font-mono);
  font-size: 0.68rem;
}

.phase-label {
  margin-top: 30px;
  color: var(--muted);
}

.phase-list strong {
  margin-top: 8px;
  color: var(--ink);
  font-size: 1.08rem;
  line-height: 1.45;
}

.phase-list p {
  margin: 12px 0 0;
  color: var(--muted);
  font-size: 0.79rem;
  line-height: 1.7;
}

.phase-range {
  margin-top: 25px;
  color: var(--blue);
  font-family: var(--font-mono);
  font-size: 0.68rem;
}

.route-section {
  padding-block: clamp(74px, 8vw, 112px);
  border-top: 1px solid var(--line-strong);
}

.route-layout {
  display: grid;
  grid-template-columns: minmax(220px, 0.62fr) minmax(0, 1.38fr);
  gap: clamp(48px, 8vw, 120px);
  align-items: start;
}

.route-intro {
  position: sticky;
  top: 98px;
}

.route-intro p:last-child {
  max-width: 330px;
  margin: 24px 0 0;
  color: var(--muted);
  font-size: 0.88rem;
  line-height: 1.8;
  text-wrap: pretty;
}

.route-list {
  margin: 0;
  padding: 0;
  border-top: 1px solid var(--line-strong);
  list-style: none;
}

.route-list > li {
  border-bottom: 1px solid var(--line-strong);
}

.route-list a {
  display: grid;
  grid-template-columns: 46px minmax(0, 1fr);
  gap: 18px;
  padding: 28px 0 30px;
  color: inherit;
  text-decoration: none;
  transition:
    padding-left 180ms ease,
    background-color 180ms ease;
}

.route-list a:hover {
  padding-left: 12px;
  background: var(--paper-raised);
}

.route-number {
  padding-top: 2px;
  color: var(--accent-text);
  font-family: var(--font-mono);
  font-size: 0.7rem;
}

.route-label {
  color: var(--muted);
}

.route-copy strong {
  display: block;
  margin-top: 7px;
  color: var(--ink);
  font-size: clamp(1.18rem, 2vw, 1.55rem);
  line-height: 1.4;
  letter-spacing: -0.025em;
}

.route-copy p {
  max-width: 580px;
  margin: 10px 0 0;
  color: var(--muted);
  font-size: 0.83rem;
  line-height: 1.75;
}

.route-seq {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 18px;
}

.route-seq i {
  min-width: 28px;
  padding: 3px 5px;
  border: 1px solid var(--line);
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: 0.62rem;
  font-style: normal;
  text-align: center;
}

.inside-section {
  position: relative;
  overflow: hidden;
  background: var(--panel);
  color: var(--panel-text);
}

.inside-section::before {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(to right, rgb(255 255 255 / 4%) 1px, transparent 1px),
    linear-gradient(to bottom, rgb(255 255 255 / 4%) 1px, transparent 1px);
  background-size: 56px 56px;
  mask-image: linear-gradient(90deg, black, transparent 76%);
  content: "";
  pointer-events: none;
}

.inside-layout {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(280px, 0.85fr);
  gap: clamp(48px, 8vw, 120px);
  padding-block: clamp(76px, 9vw, 124px);
}

.inside-copy .section-label {
  color: var(--accent);
}

.inside-copy h2 {
  max-width: 680px;
  color: var(--panel-text);
}

.inside-lede,
.inside-note {
  max-width: 580px;
  color: var(--panel-muted);
  font-size: 0.92rem;
  line-height: 1.85;
}

.inside-lede {
  margin: 28px 0 0;
}

.inside-note {
  margin: 32px 0 0;
  font-family: var(--font-mono);
  font-size: 0.68rem;
}

.package-chain {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 12px;
}

.package-chain span {
  padding: 6px 9px;
  border: 1px solid var(--panel-line);
  color: var(--panel-text);
  font-family: var(--font-mono);
  font-size: 0.68rem;
}

.package-chain i {
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 0.76rem;
  font-style: normal;
}

.method-list {
  align-self: end;
  margin: 0;
  padding: 0;
  border-top: 1px solid var(--panel-line);
  list-style: none;
}

.method-list li {
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr);
  gap: 14px;
  padding: 19px 0 20px;
  border-bottom: 1px solid var(--panel-line);
}

.method-list > li > span {
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 0.66rem;
}

.method-list strong {
  display: block;
  color: var(--panel-text);
  font-size: 0.98rem;
  font-weight: 650;
}

.method-list p {
  margin: 5px 0 0;
  color: var(--panel-muted);
  font-size: 0.78rem;
  line-height: 1.65;
}

.entry-section {
  padding-block: clamp(74px, 8vw, 112px);
}

.entry-head {
  margin-bottom: 46px;
}

.entry-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-top: 1px solid var(--line-strong);
  border-left: 1px solid var(--line-strong);
}

.entry-grid a {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr);
  gap: 14px;
  align-items: start;
  min-height: 128px;
  padding: 22px;
  border-right: 1px solid var(--line-strong);
  border-bottom: 1px solid var(--line-strong);
  color: inherit;
  text-decoration: none;
  transition:
    background-color 170ms ease,
    box-shadow 170ms ease;
}

.entry-grid a:hover {
  background: var(--paper-raised);
  box-shadow: inset 3px 0 0 var(--accent);
}

.entry-number {
  color: var(--accent-text);
  font-family: var(--font-mono);
  font-size: 0.66rem;
}

.entry-copy strong,
.entry-copy span {
  display: block;
}

.entry-copy strong {
  color: var(--ink);
  font-size: 1.02rem;
  line-height: 1.4;
}

.entry-copy span {
  margin-top: 8px;
  color: var(--muted);
  font-size: 0.78rem;
  line-height: 1.65;
}

.start-section {
  padding-block: 0 clamp(70px, 8vw, 110px);
}

.start-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) auto;
  gap: 48px;
  align-items: end;
  padding-top: 34px;
  border-top: 2px solid var(--ink);
}

.start-layout h2 {
  font-family: var(--font-mono);
  font-size: clamp(1.6rem, 3.2vw, 2.8rem);
  letter-spacing: -0.06em;
}

.start-layout p:last-child {
  max-width: 650px;
  margin: 18px 0 0;
  color: var(--muted);
  font-size: 0.86rem;
  line-height: 1.8;
}

.start-layout > a {
  display: inline-flex;
  gap: 30px;
  align-items: center;
  min-height: 52px;
  padding: 0 20px;
  background: var(--accent-solid);
  color: var(--on-accent);
  font-size: 0.9rem;
  font-weight: 650;
  text-decoration: none;
  transition:
    background-color 160ms ease,
    color 160ms ease;
}

.start-layout > a:hover {
  background: var(--ink);
  color: var(--paper);
}

.manual-home a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 4px;
}

@keyframes rise-in {
  from {
    opacity: 0;
    transform: translateY(16px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (min-width: 1081px) {
  .hero-copy .lede {
    max-width: 590px;
  }
}

@media (max-width: 1080px) {
  .hero-inner {
    grid-template-columns: minmax(0, 1fr) minmax(340px, 0.72fr);
    gap: 48px;
  }

  .phase-list a {
    min-height: 280px;
  }

  .route-layout {
    gap: 56px;
  }
}

@media (max-width: 920px) {
  .hero-inner {
    grid-template-columns: 1fr;
    gap: 54px;
  }

  .hero-copy {
    max-width: 760px;
  }

  .run-sheet {
    width: min(100%, 660px);
    transform: none;
  }

  .phase-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .phase-list li:nth-child(2) {
    border-right: 0;
  }

  .phase-list li:nth-child(3),
  .phase-list li:nth-child(4) {
    border-top: 1px solid var(--line-strong);
  }

  .phase-list a {
    min-height: 240px;
  }

  .route-layout {
    grid-template-columns: 1fr;
  }

  .route-intro {
    position: static;
  }

  .inside-layout {
    grid-template-columns: 1fr;
  }

  .method-list {
    max-width: 640px;
  }
}

@media (max-width: 720px) {
  .section-inner,
  .hero-inner,
  .hero-band {
    width: min(100% - 40px, 1240px);
  }

  .hero-inner {
    padding-block: 54px 62px;
  }

  .title-primary {
    font-size: clamp(2.75rem, 12vw, 4.5rem);
  }

  .title-secondary {
    font-size: clamp(1.82rem, 7.6vw, 2.8rem);
  }

  .hero-band {
    display: none;
  }

  .facts li {
    margin-right: 18px;
    padding-right: 18px;
  }

  .section-head {
    display: block;
  }

  .section-note {
    margin-top: 18px;
  }

  .phase-list {
    grid-template-columns: 1fr;
    margin-top: 34px;
  }

  .phase-list li,
  .phase-list li:nth-child(2) {
    border-right: 0;
    border-top: 1px solid var(--line-strong);
  }

  .phase-list a,
  .phase-list li:not(:first-child) a {
    min-height: 0;
    padding: 20px 0 22px;
  }

  .phase-list a::before,
  .phase-list li:not(:first-child) a::before {
    left: 0;
  }

  .phase-list a:hover {
    padding-left: 12px;
  }

  .phase-label {
    margin-top: 18px;
  }

  .phase-range {
    margin-top: 16px;
  }

  .route-list a {
    grid-template-columns: 32px minmax(0, 1fr);
    gap: 12px;
    padding-block: 22px 24px;
  }

  .route-list a:hover {
    padding-left: 0;
  }

  .route-seq {
    margin-top: 14px;
  }

  .inside-layout {
    padding-block: 64px;
  }

  .entry-grid {
    grid-template-columns: 1fr;
  }

  .entry-grid a {
    min-height: 0;
    padding: 19px;
  }

  .start-layout {
    grid-template-columns: 1fr;
    gap: 28px;
    align-items: start;
  }

  .start-layout > a {
    justify-self: start;
  }
}

@media (max-width: 480px) {
  .eyebrow {
    font-size: 0.64rem;
  }

  .hero h1 {
    margin-top: 20px;
  }

  .hero-actions {
    display: grid;
    grid-template-columns: 1fr;
  }

  .action {
    width: 100%;
  }

  .facts {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 13px 0;
  }

  .facts li,
  .facts li:nth-child(2) {
    margin: 0;
    padding: 0;
    border: 0;
  }

  .run-list {
    padding-inline: 16px;
  }

  .run-meta {
    align-items: flex-start;
    flex-direction: column;
    gap: 6px;
  }

  .package-chain {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
  }

  .package-chain span:last-child {
    grid-column: 1 / -1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .hero-copy,
  .run-sheet {
    animation: none;
  }

  .action,
  .phase-list a,
  .route-list a,
  .entry-grid a,
  .start-layout > a {
    transition: none;
  }
}

.index-section {
  padding-block: 0 clamp(74px, 8vw, 112px);
}

.index-groups {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-top: 1px solid var(--line-strong);
  border-left: 1px solid var(--line-strong);
}

.index-group {
  padding: 22px;
  border-right: 1px solid var(--line-strong);
  border-bottom: 1px solid var(--line-strong);
}

.index-group h3 {
  margin: 0 0 12px;
  color: var(--accent-text);
  font-family: var(--font-mono);
  font-size: 0.68rem;
  font-weight: 500;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.index-group ol {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.index-group a {
  display: block;
  padding: 5px 0;
  color: var(--text);
  font-size: 0.9rem;
  line-height: 1.5;
  text-decoration: none;
}

.index-group a:hover,
.index-group a:focus-visible {
  color: var(--accent-text);
  text-decoration: underline;
  text-underline-offset: 3px;
}

@media (max-width: 1080px) {
  .index-groups {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .index-groups {
    grid-template-columns: minmax(0, 1fr);
  }

  .index-group {
    padding: 18px 0 18px 14px;
  }
}
</style>
