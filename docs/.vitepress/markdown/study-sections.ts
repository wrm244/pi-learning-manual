import type { MarkdownOptions } from "vitepress";

// markdown-it 被 VitePress 打包进 dist，项目里不能直接 import。
// 从 vitepress 暴露的 config 签名里反推出需要的类型。
type MarkdownIt = Parameters<NonNullable<MarkdownOptions["config"]>>[0];
type State = Parameters<Parameters<MarkdownIt["core"]["ruler"]["push"]>[1]>[0];
type Token = State["tokens"][number];

/**
 * 章节骨架里反复出现的小节。
 *
 * 出现次数够多（每种 58–86 章），值得有一套固定的视觉语法：
 * 读者在第 3 章学会的版式，到第 80 章依然成立。
 */
const STUDY_SECTIONS: Record<string, string> = {
  本章目标: "goal",
  前置知识: "prereq",
  关键术语: "terms",
  自测: "quiz",
  练习: "practice",
  下一章: "next"
};

/** `第 43 章 逐步追踪 Agent Loop` → 章号、章序号、标题 */
const CHAPTER_TITLE = /^(第)\s*(\d+)\s*(章)\s+(.+)$/u;

/** 技术阅读速度：约 350 个汉字/分钟 */
const CHARS_PER_MINUTE = 350;

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/gu;
const LATIN_WORD = /[A-Za-z0-9_]+/g;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function headingText(token: Token | undefined): string {
  return token?.type === "inline" ? token.content.trim() : "";
}

function htmlBlock(state: State, html: string): Token {
  const token = new state.Token("html_block", "", 0);
  token.content = `${html}\n`;
  token.block = true;
  return token;
}

function htmlInline(state: State, html: string): Token {
  const token = new state.Token("html_inline", "", 0);
  token.content = html;
  return token;
}

/**
 * 把 h1 的首段文字拆成「章号标签 + 标题」。
 * 只改 inline 的 children，不动 content，所以锚点 id 和页面标题都不受影响。
 */
function splitChapterTitle(state: State, inline: Token | undefined): void {
  if (inline?.type !== "inline" || !inline.children) return;

  const index = inline.children.findIndex(
    (child) => child.type === "text" && CHAPTER_TITLE.test(child.content)
  );
  if (index < 0) return;

  const [, ordinal, number, unit, title] = CHAPTER_TITLE.exec(inline.children[index].content)!;
  const label = `${ordinal} <span class="chapter-num">${escapeHtml(number)}</span> ${unit}`;

  inline.children.splice(
    index,
    1,
    htmlInline(state, `<span class="chapter-no">${label}</span>`),
    htmlInline(state, `<span class="chapter-title">${escapeHtml(title)}</span>`)
  );
}

/** 估算读完本章需要的分钟数：正文按字算，代码读得慢，按 0.35 字算。 */
function readingMinutes(tokens: Token[]): number {
  let chars = 0;

  for (const token of tokens) {
    if (token.type === "fence" || token.type === "code_block") {
      chars += token.content.length * 0.35;
    } else if (token.type === "inline") {
      const cjk = token.content.match(CJK)?.length ?? 0;
      const words = token.content.match(LATIN_WORD)?.length ?? 0;
      chars += cjk + words * 1.5;
    }
  }

  return Math.max(1, Math.round(chars / CHARS_PER_MINUTE));
}

export function studySections(md: MarkdownIt): void {
  md.core.ruler.push("study_sections", (state) => {
    const source = state.tokens;
    const tokens: Token[] = [];
    const minutes = readingMinutes(source);
    let openSection = false;
    let hasMeta = false;
    let pendingMeta = false;

    for (let i = 0; i < source.length; i++) {
      const token = source[i];

      if (token.type === "heading_open" && token.tag === "h1") {
        splitChapterTitle(state, source[i + 1]);
        // 阅读时长是独立段落，要等 </h1> 之后再插入。
        if (!hasMeta && CHAPTER_TITLE.test(headingText(source[i + 1]))) {
          hasMeta = true;
          pendingMeta = true;
        }
      }

      if (token.type === "heading_close" && token.tag === "h1" && pendingMeta) {
        pendingMeta = false;
        tokens.push(token, htmlBlock(state, `<p class="chapter-meta">约 ${minutes} 分钟读完</p>`));
        continue;
      }

      if (token.type === "heading_open" && token.tag === "h2") {
        if (openSection) {
          tokens.push(htmlBlock(state, "</section>"));
          openSection = false;
        }
        const kind = STUDY_SECTIONS[headingText(source[i + 1])];
        if (kind) {
          tokens.push(htmlBlock(state, `<section class="study study--${kind}">`));
          openSection = true;
        }
      }

      if (token.type === "table_open") tokens.push(htmlBlock(state, '<div class="table-wrap">'));

      tokens.push(token);
      if (token.type === "table_close") tokens.push(htmlBlock(state, "</div>"));
    }

    if (openSection) tokens.push(htmlBlock(state, "</section>"));
    state.tokens = tokens;
  });
}
