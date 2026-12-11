<script setup lang="ts">
import { withBase } from "vitepress";

const routes = [
  {
    label: "零基础",
    title: "先把语言和运行时补齐",
    description: "从变量、闭包、Promise 讲到文件、流、子进程和 HTTP。每章只引入一个机制。",
    sequence: "03 → 04 → 10 → 20",
    link: "/guide/00-roadmap",
    tone: "blue"
  },
  {
    label: "先理解 Agent",
    title: "沿一次请求看完整闭环",
    description: "先搞清消息、工具调用、上下文与 Session 树，再回头补 Node 细节。",
    sequence: "40 → 41 → 43 → 47",
    link: "/guide/40-llm-basics",
    tone: "amber"
  },
  {
    label: "直接读源码",
    title: "从入口追到工具执行",
    description: "按调用链阅读 packages，不被目录结构淹没。图表和 trace 对应真实源码。",
    sequence: "52 → 54 → 51 → 44",
    link: "/guide/86-source-reading-map",
    tone: "green"
  }
];

const entries = [
  ["第一次运行", "安装、Node 版本与最小命令", "/guide/02-dev-environment"],
  ["Agent Loop", "模型、工具和事件如何循环", "/guide/43-agent-loop-trace"],
  ["Session 树", "追加式历史、分支与上下文投影", "/guide/47-session-tree"],
  ["写一个工具", "从 TypeBox 参数到 toolResult", "/guide/81-pi-custom-tool"],
  ["全栈案例", "HTTP、SSE、JSONL 与取消", "/guide/84-fullstack-agent"],
  ["分级练习", "按基础、Agent、全栈三层练习", "/guide/87-exercises"]
];
</script>

<template>
  <main class="manual-home">
    <section class="hero">
      <div class="hero-copy">
        <p class="kicker"><span aria-hidden="true"></span>Pi 源码学习手册</p>
        <h1>从 JavaScript 小白，<br />到 Agent 运行时内部</h1>
        <p class="lede">
          这不是一份 API 摘要。手册从一个具体请求出发，拆开消息、工具调用、
          Session、Compaction 与 Node 全栈实现，再把每一步对应回 Pi 源码。
        </p>
        <p class="audience">
          写给只懂一点 JavaScript、还没系统用过 Node.js 的读者。代码示例默认从零解释，
          不要求付费模型账号。
        </p>
        <div class="hero-actions">
          <a class="button primary" :href="withBase('/guide/00-roadmap')">打开学习路线</a>
          <a class="button secondary" :href="withBase('/guide/01-project-map')">先看仓库地图</a>
        </div>
        <dl class="facts">
          <div><dt>79</dt><dd>章系统教程</dd></div>
          <div><dt>230</dt><dd>张 Mermaid 图</dd></div>
          <div><dt>3</dt><dd>条阅读路线</dd></div>
        </dl>
      </div>

      <aside class="trace" aria-label="一次 Agent 请求的执行轨迹">
        <div class="trace-bar">
          <span>request.trace</span>
          <span>agent loop</span>
        </div>
        <ol>
          <li>
            <span class="step">01</span>
            <div>
              <code>user.prompt</code>
              <p>用户输入进入 AgentSession，触发生成上下文。</p>
            </div>
          </li>
          <li>
            <span class="step">02</span>
            <div>
              <code>context.build</code>
              <p>系统提示词、历史投影和工具声明组成一次请求。</p>
            </div>
          </li>
          <li>
            <span class="step">03</span>
            <div>
              <code>provider.stream</code>
              <p>文本、thinking 和 toolCall 以事件流到达。</p>
            </div>
          </li>
          <li>
            <span class="step">04</span>
            <div>
              <code>tool.execute</code>
              <p>工具结果写回消息，再进入下一轮模型请求。</p>
            </div>
          </li>
          <li>
            <span class="step">05</span>
            <div>
              <code>agent_settled</code>
              <p>重试、压缩和队列都结束后，才真正空闲。</p>
            </div>
          </li>
        </ol>
        <p class="trace-note">本图是执行顺序示意，具体事件名对应第 43 章。</p>
      </aside>
    </section>

    <section class="routes" aria-labelledby="routes-title">
      <div class="section-head">
        <h2 id="routes-title">三条路线，不是三套课程</h2>
        <p>所有章节共用。先选你当前要解决的问题，遇到缺口再回查基础。</p>
      </div>
      <div class="route-map">
        <a
          v-for="route in routes"
          :key="route.label"
          class="route"
          :class="`tone-${route.tone}`"
          :href="withBase(route.link)"
        >
          <span class="route-label">{{ route.label }}</span>
          <h3>{{ route.title }}</h3>
          <p>{{ route.description }}</p>
          <code>{{ route.sequence }}</code>
          <span class="route-link">进入这条路线<span aria-hidden="true">→</span></span>
        </a>
      </div>
    </section>

    <section class="method" aria-labelledby="method-title">
      <div class="method-copy">
        <h2 id="method-title">先看问题，再看机制，<br />最后核对源码</h2>
        <p>
          每章都尽量从一个可观察的现象开始。你会先看到错误输出或执行轨迹，
          再理解背后的机制，最后回到真实文件确认函数名和字段名。
        </p>
        <p>
          “记住结论”不够。你要能用自己的话解释：数据从哪里来、下一步调用什么、
          失败时谁负责恢复。
        </p>
      </div>
      <ol class="method-steps">
        <li>
          <span>1</span>
          <div><strong>先预测</strong><p>运行前先猜输出、顺序或状态变化。</p></div>
        </li>
        <li>
          <span>2</span>
          <div><strong>再运行</strong><p>用最小示例验证，不依赖真实付费模型。</p></div>
        </li>
        <li>
          <span>3</span>
          <div><strong>读源码</strong><p>把示例里的概念对应到真实类型和函数。</p></div>
        </li>
        <li>
          <span>4</span>
          <div><strong>做自测</strong><p>能讲清机制、边界和错误路径才继续。</p></div>
        </li>
      </ol>
    </section>

    <section class="entry-section" aria-labelledby="entry-title">
      <div class="section-head">
        <h2 id="entry-title">带着一个目标进入</h2>
        <p>不必从第一页顺序读完。下面六个入口覆盖最常见的起点。</p>
      </div>
      <div class="entry-list">
        <a
          v-for="[title, description, link] in entries"
          :key="link"
          :href="withBase(link)"
        >
          <strong>{{ title }}</strong>
          <span>{{ description }}</span>
          <span class="entry-arrow" aria-hidden="true">→</span>
        </a>
      </div>
    </section>

    <section class="closing">
      <p>第一次读，先完成路线页和仓库地图。不要直接跳进最深的运行时章节。</p>
      <a :href="withBase('/guide/00-roadmap')">从第 00 章开始</a>
    </section>
  </main>
</template>

<style scoped>
.manual-home {
  --ink: var(--vp-c-text-1);
  --muted: var(--vp-c-text-2);
  --line: var(--vp-c-divider);
  --paper: var(--vp-c-bg);
  --soft: var(--vp-c-bg-soft);
  --blue: #2f4bdf;
  --amber: #b26500;
  --green: #08795c;
  overflow: hidden;
}

.dark .manual-home {
  --blue: #8da6ff;
  --amber: #f3b64d;
  --green: #5dd3aa;
}

.hero,
.routes,
.method,
.entry-section,
.closing {
  width: min(1180px, calc(100% - 48px));
  margin-inline: auto;
}

.hero {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(360px, 0.82fr);
  gap: clamp(40px, 6vw, 88px);
  align-items: center;
  padding-block: clamp(72px, 9vw, 128px) clamp(64px, 8vw, 104px);
}

.hero::before {
  position: absolute;
  z-index: -1;
  inset: 0 -100vw;
  border-bottom: 1px solid var(--line);
  background-image:
    linear-gradient(to right, color-mix(in srgb, var(--line) 34%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in srgb, var(--line) 34%, transparent) 1px, transparent 1px);
  background-size: 32px 32px;
  mask-image: linear-gradient(to bottom, black, transparent 92%);
  content: "";
}

.hero-copy {
  max-width: 690px;
}

.kicker {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 24px;
  color: var(--blue);
  font-size: 0.875rem;
  font-weight: 700;
}

.kicker span {
  width: 22px;
  height: 2px;
  background: currentcolor;
}

.hero h1 {
  margin: 0;
  color: var(--ink);
  font-family: "Songti SC", STSong, "Noto Serif CJK SC", "Source Han Serif SC", serif;
  font-size: clamp(2.5rem, 1.8rem + 2.9vw, 3.5rem);
  font-weight: 700;
  letter-spacing: -0.045em;
  line-height: 1.08;
  text-wrap: balance;
}

.lede {
  max-width: 62ch;
  margin: 28px 0 0;
  color: var(--ink);
  font-size: clamp(1.05rem, 0.98rem + 0.36vw, 1.28rem);
  line-height: 1.8;
  text-wrap: pretty;
}

.audience {
  max-width: 60ch;
  margin: 16px 0 0;
  color: var(--muted);
  font-size: 0.95rem;
  line-height: 1.8;
  text-wrap: pretty;
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 32px;
}

.button {
  display: inline-flex;
  align-items: center;
  min-block-size: 44px;
  padding: 10px 18px;
  border: 1px solid var(--line);
  border-radius: 6px;
  color: var(--ink);
  font-size: 0.925rem;
  font-weight: 700;
  text-decoration: none;
}

.button.primary {
  border-color: var(--blue);
  background: var(--blue);
  color: #fff;
}

.dark .button.primary {
  color: #0b1020;
}

.button:hover {
  border-color: var(--blue);
}

.button:focus-visible,
.route:focus-visible,
.entry-list a:focus-visible,
.closing a:focus-visible {
  outline: 3px solid var(--vp-c-brand-1);
  outline-offset: 3px;
}

.facts {
  display: flex;
  gap: 0;
  margin: 36px 0 0;
}

.facts div {
  display: flex;
  align-items: baseline;
  gap: 7px;
  padding-inline: 18px;
  border-left: 1px solid var(--line);
}

.facts div:first-child {
  padding-left: 0;
  border-left: 0;
}

.facts dt {
  color: var(--ink);
  font-family: ui-monospace, "SFMono-Regular", Menlo, monospace;
  font-size: 1.1rem;
  font-weight: 700;
}

.facts dd {
  margin: 0;
  color: var(--muted);
  font-size: 0.8rem;
}

.trace {
  position: relative;
  border: 1px solid color-mix(in srgb, var(--blue) 34%, var(--line));
  border-radius: 8px;
  background: color-mix(in srgb, var(--vp-c-bg-alt) 88%, transparent);
  box-shadow: 14px 14px 0 color-mix(in srgb, var(--blue) 8%, transparent);
}

.trace::before {
  position: absolute;
  top: 42px;
  bottom: 42px;
  left: 36px;
  width: 1px;
  background: color-mix(in srgb, var(--blue) 30%, var(--line));
  content: "";
}

.trace-bar {
  display: flex;
  justify-content: space-between;
  padding: 13px 16px;
  border-bottom: 1px solid var(--line);
  color: var(--muted);
  font-family: ui-monospace, "SFMono-Regular", Menlo, monospace;
  font-size: 0.72rem;
}

.trace ol {
  display: grid;
  gap: 0;
  margin: 0;
  padding: 12px 16px;
  list-style: none;
}

.trace li {
  position: relative;
  display: grid;
  grid-template-columns: 40px 1fr;
  gap: 12px;
  padding: 12px 0;
}

.trace li + li {
  border-top: 1px dashed color-mix(in srgb, var(--line) 72%, transparent);
}

.step {
  position: relative;
  z-index: 1;
  align-self: start;
  width: 22px;
  padding-block: 2px;
  border: 1px solid color-mix(in srgb, var(--blue) 38%, var(--line));
  border-radius: 4px;
  background: var(--vp-c-bg-alt);
  color: var(--blue);
  font-family: ui-monospace, "SFMono-Regular", Menlo, monospace;
  font-size: 0.64rem;
  text-align: center;
}

.trace code {
  color: var(--ink);
  font-size: 0.78rem;
  font-weight: 700;
}

.trace p {
  margin: 5px 0 0;
  color: var(--muted);
  font-size: 0.77rem;
  line-height: 1.6;
}

.trace-note {
  margin: 0;
  padding: 12px 16px 14px;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: 0.68rem;
  line-height: 1.6;
}

.routes,
.method,
.entry-section {
  padding-block: clamp(60px, 8vw, 96px);
}

.routes,
.entry-section {
  border-top: 1px solid var(--line);
}

.section-head {
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(280px, 0.65fr);
  gap: 40px;
  align-items: end;
  margin-bottom: 36px;
}

.section-head h2,
.method h2 {
  margin: 0;
  color: var(--ink);
  font-family: "Songti SC", STSong, "Noto Serif CJK SC", serif;
  font-size: clamp(1.8rem, 1.45rem + 1.2vw, 2.65rem);
  letter-spacing: -0.035em;
  line-height: 1.2;
  text-wrap: balance;
}

.section-head p {
  margin: 0;
  color: var(--muted);
  font-size: 0.95rem;
  line-height: 1.75;
}

.route-map {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-top: 2px solid var(--ink);
  border-bottom: 1px solid var(--line);
}

.route {
  --tone: var(--blue);
  display: flex;
  min-height: 290px;
  flex-direction: column;
  gap: 14px;
  padding: 24px 24px 22px;
  color: var(--ink);
  text-decoration: none;
}

.route + .route {
  border-left: 1px solid var(--line);
}

.tone-amber {
  --tone: var(--amber);
}

.tone-green {
  --tone: var(--green);
}

.route::before {
  width: 36px;
  height: 4px;
  border-radius: 1px;
  background: var(--tone);
  content: "";
}

.route-label {
  color: var(--tone);
  font-size: 0.78rem;
  font-weight: 800;
}

.route h3 {
  margin: 0;
  font-size: 1.18rem;
  line-height: 1.4;
  text-wrap: balance;
}

.route p {
  margin: 0;
  color: var(--muted);
  font-size: 0.9rem;
  line-height: 1.75;
}

.route code {
  margin-top: auto;
  padding-top: 14px;
  border-top: 1px dashed var(--line);
  background: transparent;
  color: var(--tone);
  font-size: 0.76rem;
}

.route-link {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 0.82rem;
  font-weight: 700;
}

.route:hover .route-link {
  text-decoration: underline;
  text-underline-offset: 4px;
}

.route:hover .route-link span {
  transform: translateX(3px);
}

.route-link span {
  transition: transform 150ms ease;
}

.method {
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(320px, 0.8fr);
  gap: clamp(40px, 7vw, 96px);
  align-items: start;
}

.method-copy {
  max-width: 600px;
}

.method-copy p {
  margin: 18px 0 0;
  color: var(--muted);
  line-height: 1.8;
  text-wrap: pretty;
}

.method-steps {
  margin: 0;
  padding: 0;
  border-top: 2px solid var(--ink);
  list-style: none;
}

.method-steps li {
  display: grid;
  grid-template-columns: 32px 1fr;
  gap: 14px;
  padding: 17px 0;
  border-bottom: 1px solid var(--line);
}

.method-steps > li > span {
  color: var(--amber);
  font-family: ui-monospace, "SFMono-Regular", Menlo, monospace;
  font-size: 0.8rem;
  font-weight: 700;
}

.method-steps strong {
  color: var(--ink);
  font-size: 0.94rem;
}

.method-steps p {
  margin: 3px 0 0;
  color: var(--muted);
  font-size: 0.84rem;
  line-height: 1.6;
}

.entry-list {
  border-top: 2px solid var(--ink);
}

.entry-list a {
  display: grid;
  grid-template-columns: minmax(140px, 0.45fr) minmax(0, 1fr) 24px;
  gap: 24px;
  align-items: center;
  padding: 18px 4px;
  border-bottom: 1px solid var(--line);
  color: var(--ink);
  text-decoration: none;
}

.entry-list strong {
  font-size: 0.96rem;
}

.entry-list a > span:not(.entry-arrow) {
  color: var(--muted);
  font-size: 0.88rem;
}

.entry-arrow {
  color: var(--blue);
  font-size: 1.1rem;
  transition: transform 150ms ease;
}

.entry-list a:hover strong {
  color: var(--blue);
}

.entry-list a:hover .entry-arrow {
  transform: translateX(4px);
}

.closing {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding-block: 32px 64px;
  border-top: 1px solid var(--line);
}

.closing p {
  margin: 0;
  color: var(--muted);
  font-size: 0.9rem;
}

.closing a {
  flex: none;
  border-bottom: 1px solid currentcolor;
  color: var(--blue);
  font-weight: 700;
  text-decoration: none;
}

@media (max-width: 920px) {
  .hero {
    grid-template-columns: 1fr;
    gap: 48px;
  }

  .trace {
    max-width: 620px;
    box-shadow: 9px 9px 0 color-mix(in srgb, var(--blue) 8%, transparent);
  }

  .route-map {
    grid-template-columns: 1fr;
  }

  .route {
    min-height: 0;
  }

  .route + .route {
    border-top: 1px solid var(--line);
    border-left: 0;
  }

  .method,
  .section-head {
    grid-template-columns: 1fr;
    gap: 20px;
  }
}

@media (max-width: 640px) {
  .hero,
  .routes,
  .method,
  .entry-section,
  .closing {
    width: min(100% - 36px, 1180px);
  }

  .hero {
    padding-top: 56px;
  }

  .hero h1 {
    font-size: clamp(1.95rem, 1.65rem + 1.5vw, 2.25rem);
  }

  .facts {
    flex-wrap: wrap;
    row-gap: 12px;
  }

  .facts div {
    padding-inline: 12px;
  }

  .trace {
    box-shadow: 6px 6px 0 color-mix(in srgb, var(--blue) 8%, transparent);
  }

  .entry-list a {
    grid-template-columns: 1fr 20px;
    gap: 6px 12px;
    padding-block: 16px;
  }

  .entry-list a > span:not(.entry-arrow) {
    grid-column: 1;
  }

  .entry-arrow {
    grid-column: 2;
    grid-row: 1 / span 2;
  }

  .closing {
    align-items: flex-start;
    flex-direction: column;
  }
}

@media (prefers-reduced-motion: reduce) {
  .route-link span,
  .entry-arrow {
    transition: none;
  }
}
</style>
