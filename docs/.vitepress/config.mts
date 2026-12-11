import { defineConfig } from "vitepress";
import type { HeadConfig } from "vitepress";
import { studySections } from "./markdown/study-sections";

const guide = (file: string) => `/guide/${file}`;

const SITE_URL = "https://wrm244.github.io/pi-learning-manual";
const SITE_NAME = "Pi Agent 学习手册";
const DEFAULT_DESCRIPTION = "从 JavaScript 到 Agent 运行时的系统学习手册";
const OG_IMAGE = `${SITE_URL}/og-cover.png`;

// 章节所属分组用于生成面包屑结构化数据；编号并非严格连续，按区段归属。
const CHAPTER_GROUPS: Array<[number, number, string]> = [
  [0, 6, "开始"],
  [10, 19, "JavaScript 基础"],
  [20, 29, "Node.js 基础"],
  [30, 37, "工程化"],
  [39, 49, "Agent 原理"],
  [50, 61, "Pi 核心源码"],
  [62, 69, "高级运行时"],
  [70, 79, "Node 全栈"],
  [80, 89, "实战"],
  [90, 99, "附录"]
];

function chapterGroup(relativePath: string): string | null {
  const match = relativePath.match(/(?:^|\/)(\d+)-/);
  if (!match) return null;
  const no = Number(match[1]);
  const group = CHAPTER_GROUPS.find(([from, to]) => no >= from && no <= to);
  return group?.[2] ?? null;
}

function pageRoute(relativePath: string): string {
  if (!relativePath || relativePath === "index.md") return "/";
  const withoutExt = relativePath.replace(/\.md$/, "");
  const trimmed = withoutExt.replace(/(^|\/)index$/, "$1");
  return `/${trimmed}`;
}

function plainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&ZeroWidthSpace;/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function clipDescription(text: string): string {
  if (text.length <= 120) return text;
  const part = text.slice(0, 120);
  const cut = Math.max(part.lastIndexOf("。"), part.lastIndexOf("！"), part.lastIndexOf("？"), part.lastIndexOf("；"), part.lastIndexOf("，"));
  return cut >= 40 ? `${part.slice(0, cut + 1)}…` : `${part.trimEnd()}…`;
}

function seoDescription(pageData: { frontmatter: Record<string, unknown>; relativePath: string }, content: string, fallback: string): string {
  const frontmatter = pageData.frontmatter.description;
  if (typeof frontmatter === "string" && frontmatter.trim()) return clipDescription(frontmatter.trim());

  const goal = content.match(/<section class="study study--goal">[\s\S]*?<p>([\s\S]*?)<\/p>/);
  const fromGoal = goal ? plainText(goal[1]) : "";
  if (fromGoal) return clipDescription(fromGoal);

  if (pageData.relativePath === "index.md") {
    return "写给 JavaScript 基础薄弱、还没系统用过 Node.js 的读者。从语言与运行时补起，再沿一条真实请求链路理解消息、工具、Session 与 Context，最后回到 Pi 源码。";
  }
  return clipDescription(fallback || DEFAULT_DESCRIPTION);
}

function jsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}
function pageTitle(pageData: { frontmatter: Record<string, unknown>; relativePath: string }, content: string, fallback: string): string {
  const frontmatter = pageData.frontmatter.title;
  if (typeof frontmatter === "string" && frontmatter.trim()) return frontmatter.trim();
  if (pageData.relativePath === "index.md") return SITE_NAME;

  const h1 = content.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/);
  const fromH1 = h1
    ? plainText(h1[1].replace(/<\/span>(?=\s*<span)/g, "</span> ").replace(/\u200b/g, ""))
    : "";
  return fromH1 || fallback || SITE_NAME;
}

function escapeHtmlText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
export default defineConfig({
    lang: "zh-CN",
    title: "Pi Agent 学习手册",
    description: "从 JavaScript 到 Agent 运行时的系统学习手册",
    base: "/pi-learning-manual/",
    cleanUrls: true,
    lastUpdated: true,
    head: [
      ["link", { rel: "icon", href: "/pi-learning-manual/pi-mark.svg" }],
      [
        "meta",
        {
          name: "theme-color",
          media: "(prefers-color-scheme: light)",
          content: "#f6f7f9"
        }
      ],
      [
        "meta",
        {
          name: "theme-color",
          media: "(prefers-color-scheme: dark)",
          content: "#0f1217"
        }
      ],
      ["meta", { name: "color-scheme", content: "light dark" }],
      ["meta", { property: "og:type", content: "website" }],
      ["meta", { property: "og:title", content: "Pi Agent 学习手册" }],
      [
        "meta",
        {
          property: "og:description",
          content: "从 JavaScript、Node.js 到 Agent 运行时与全栈实战"
        }
      ],
      ["meta", { property: "og:site_name", content: SITE_NAME }],
      ["meta", { property: "og:locale", content: "zh_CN" }],
      ["meta", { property: "og:image", content: OG_IMAGE }],
      ["meta", { property: "og:image:width", content: "1200" }],
      ["meta", { property: "og:image:height", content: "630" }],
      ["meta", { property: "og:image:alt", content: "Pi Agent 学习手册" }],
      ["meta", { name: "twitter:card", content: "summary_large_image" }],
      ["meta", { name: "twitter:title", content: SITE_NAME }],
      ["meta", { name: "twitter:description", content: "从 JavaScript、Node.js 到 Agent 运行时与全栈实战" }],
      ["meta", { name: "twitter:image", content: OG_IMAGE }],
      ["meta", { name: "author", content: "Pi 学习手册" }],
      ["meta", { name: "robots", content: "index,follow" }]
    ],
    sitemap: {
      hostname: `${SITE_URL}/`,
      changefreq: "weekly",
      priority: 0.6,
      lastmodDateOnly: true
    },
    transformHead({ pageData, content, description, title }) {
      const route = pageRoute(pageData.relativePath);
      const url = route === "/" ? `${SITE_URL}/` : `${SITE_URL}${route}`;
      const pageDescription = seoDescription(pageData, content, description);
      const pageTitleText = pageTitle(pageData, content, title);
      const ogTitle = pageTitleText === SITE_NAME
        ? SITE_NAME
        : `${pageTitleText.replace(/^第\s*\d+\s*章\s*/, "")} | ${SITE_NAME}`;
      const ogType = pageData.relativePath === "index.md" ? "website" : "article";
      const isChapter = pageData.relativePath !== "index.md" && /guide\//.test(pageData.relativePath);
      const group = chapterGroup(pageData.relativePath);
      const modified = pageData.lastUpdated
        ? new Date(pageData.lastUpdated).toISOString()
        : undefined;

      const breadcrumb = {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "首页", item: `${SITE_URL}/` },
          ...(group && isChapter
            ? [{ "@type": "ListItem", position: 2, name: group }]
            : []),
          ...(isChapter
            ? [{ "@type": "ListItem", position: group ? 3 : 2, name: pageTitleText, item: url }]
            : [])
        ]
      };

      const structured = pageData.relativePath === "index.md"
        ? {
            "@context": "https://schema.org",
            "@type": "WebSite",
            name: SITE_NAME,
            url: `${SITE_URL}/`,
            description: pageDescription,
            inLanguage: "zh-CN",
            publisher: { "@type": "Organization", name: "Pi 学习手册" }
          }
        : {
            "@context": "https://schema.org",
            "@type": isChapter ? "TechArticle" : "WebPage",
            headline: pageTitleText,
            description: pageDescription,
            url,
            inLanguage: "zh-CN",
            isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${SITE_URL}/` },
            author: { "@type": "Organization", name: "Pi 学习手册" },
            publisher: { "@type": "Organization", name: "Pi 学习手册" },
            ...(modified ? { dateModified: modified } : {})
          };

      return [
        ["link", { rel: "canonical", href: url }],
        ["link", { rel: "alternate", hreflang: "zh-CN", href: url }],
        ["meta", { name: "description", content: pageDescription }],
        ["meta", { property: "og:type", content: ogType }],
        ["meta", { property: "og:title", content: ogTitle }],
        ["meta", { property: "og:description", content: pageDescription }],
        ["meta", { property: "og:url", content: url }],
        ["meta", { name: "twitter:title", content: ogTitle }],
        ["meta", { name: "twitter:description", content: pageDescription }],
        ["script", { type: "application/ld+json" }, jsonLd(structured)],
        ...(isChapter
          ? [["script", { type: "application/ld+json" }, jsonLd(breadcrumb)]] as HeadConfig[]
          : [])
      ];
    },
    transformHtml(html, _id, ctx) {
      const name = pageTitle(ctx.pageData, ctx.content, ctx.title);
      const fullTitle = name === SITE_NAME ? SITE_NAME : `${name} | ${SITE_NAME}`;
      return html.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtmlText(fullTitle)}</title>`);
    },
    markdown: {
      lineNumbers: true,
      theme: { light: "github-light-default", dark: "github-dark-default" },
      config(md) {
        studySections(md);

        const defaultFence =
          md.renderer.rules.fence ??
          ((tokens, idx, options, env, self) =>
            self.renderToken(tokens, idx, options));

        md.renderer.rules.fence = (tokens, idx, options, env, self) => {
          const token = tokens[idx];
          const language = token.info.trim();

          // 图表演染交给 <Mermaid> 组件按需加载，只有真正含图的页面才会
          // 下载 mermaid（之前每个页面都会预加载 1.7MB 的图表代码）。
          if (language === "mermaid" || language === "mmd") {
            return `<Mermaid graph="${encodeURIComponent(
              token.content
            )}" id="mermaid-${idx}"></Mermaid>`;
          }

          return defaultFence(tokens, idx, options, env, self);
        };
      }
    },
    themeConfig: {
      logo: "/pi-mark.svg",
      siteTitle: "Pi Agent 学习手册",
      nav: [
        { text: "开始", link: guide("00-roadmap") },
        { text: "源码地图", link: guide("86-source-reading-map") },
        { text: "练习", link: guide("87-exercises") },
        { text: "术语", link: guide("90-glossary") }
      ],
      sidebar: [
        {
          text: "开始",
          items: [
            { text: "手册首页", link: "/" },
            { text: "学习路线", link: guide("00-roadmap") },
            { text: "仓库地图", link: guide("01-project-map") },
            { text: "开发环境", link: guide("02-dev-environment") },
            { text: "终端与读代码", link: guide("03-terminal-and-reading-code") },
            { text: "第一次写 JavaScript", link: guide("04-js-first-steps") },
            { text: "先看懂 Agent", link: guide("05-first-agent-request") },
            { text: "异步思维入门", link: guide("06-js-asynchronous-thinking") }
          ]
        },
        {
          text: "JavaScript 基础",
          collapsed: false,
          items: [
            { text: "10 运行模型", link: guide("10-js-runtime") },
            { text: "11 值、对象与 JSON", link: guide("11-js-values-json") },
            { text: "12 函数与闭包", link: guide("12-js-functions-closures") },
            { text: "13 常用语法", link: guide("13-js-syntax-destructuring") },
            { text: "14 ES Modules", link: guide("14-js-modules") },
            { text: "15 Promise", link: guide("15-js-promises") },
            { text: "16 async/await", link: guide("16-js-async-await") },
            { text: "17 错误与类型", link: guide("17-js-errors-types") },
            { text: "18 类与 this", link: guide("18-js-classes-this") },
            { text: "19 TypeScript", link: guide("19-ts-for-js") }
          ]
        },
        {
          text: "Node.js 基础",
          collapsed: false,
          items: [
            { text: "20 进程与事件循环", link: guide("20-node-process-event-loop") },
            { text: "21 argv、env 与 cwd", link: guide("21-node-argv-env-cwd") },
            { text: "22 文件系统", link: guide("22-node-fs") },
            { text: "23 path 与 URL", link: guide("23-node-path-url") },
            { text: "24 Buffer", link: guide("24-node-buffer") },
            { text: "25 Stream 与 JSONL", link: guide("25-node-streams-jsonl") },
            { text: "26 子进程", link: guide("26-node-child-process") },
            { text: "27 HTTP 与 SSE", link: guide("27-node-http-sse") },
            { text: "28 AbortSignal", link: guide("28-node-abort-signals") },
            { text: "29 调试与性能", link: guide("29-node-debug-performance") }
          ]
        },
        {
          text: "工程化",
          collapsed: true,
          items: [
            { text: "30 npm workspaces", link: guide("30-npm-workspaces") },
            { text: "31 TypeScript 项目", link: guide("31-typescript-project") },
            { text: "32 测试", link: guide("32-testing") },
            { text: "33 Monorepo 构建", link: guide("33-monorepo-build") },
            { text: "34 安全与沙箱", link: guide("34-security-trust-sandbox") },
            { text: "35 模块解析与包边界", link: guide("35-node-modules-internals") },
            { text: "36 边界校验与错误", link: guide("36-validation-error-design") },
            { text: "37 日志与可观测性", link: guide("37-node-logging-observability") }
          ]
        },
        {
          text: "Agent 原理",
          collapsed: false,
          items: [
            { text: "40 LLM 与消息", link: guide("40-llm-basics") },
            { text: "41 Tool Calling", link: guide("41-tool-calling") },
            { text: "42 流式响应", link: guide("42-streaming-events") },
            { text: "43 Agent Loop", link: guide("43-agent-loop-trace") },
            { text: "44 工具执行", link: guide("44-tool-execution") },
            { text: "45 上下文组装", link: guide("45-context-assembly") },
            { text: "46 Steering 与 settle", link: guide("46-steering-followup-settle") },
            { text: "47 Session 树", link: guide("47-session-tree") },
            { text: "48 Compaction", link: guide("48-compaction") },
            { text: "49 重试与幂等", link: guide("49-retry-recovery") },
            { text: "39 Provider 接入", link: guide("39-llm-provider-integration") }
          ]
        },
        {
          text: "Pi 核心源码",
          collapsed: true,
          items: [
            { text: "50 pi-ai", link: guide("50-pi-ai") },
            { text: "51 pi-agent-core", link: guide("51-pi-agent-core") },
            { text: "52 启动流程", link: guide("52-coding-agent-startup") },
            { text: "53 SessionManager", link: guide("53-session-manager") },
            { text: "54 AgentSession", link: guide("54-agent-session") },
            { text: "55 Prompt 与 Skill", link: guide("55-system-prompt-skills") },
            { text: "56 内置工具", link: guide("56-built-in-tools") },
            { text: "57 扩展系统", link: guide("57-extensions") },
            { text: "58 MCP", link: guide("58-mcp") },
            { text: "59 Codemode", link: guide("59-codemode") },
            { text: "60 TUI", link: guide("60-tui") },
            { text: "61 RPC、JSON 与 SDK", link: guide("61-rpc-json-sdk") }
          ]
        },
        {
          text: "高级运行时",
          collapsed: true,
          items: [
            { text: "62 Durable", link: guide("62-durable") },
            { text: "63 Chord", link: guide("63-chord") },
            { text: "64 p4", link: guide("64-p4") },
            { text: "65 p2", link: guide("65-p2") },
            { text: "66 Env", link: guide("66-env") },
            { text: "67 Schema", link: guide("67-schema") },
            { text: "68 Telemetry", link: guide("68-telemetry") },
            { text: "69 事件驱动服务", link: guide("69-event-driven-services") }
          ]
        },
        {
          text: "Node 全栈",
          collapsed: true,
          items: [
            { text: "70 HTTP 服务", link: guide("70-http-server") },
            { text: "71 API 与认证", link: guide("71-http-api-auth") },
            { text: "72 SSE 与 WebSocket", link: guide("72-sse-websocket") },
            { text: "73 持久化", link: guide("73-persistence-sqlite-jsonl") },
            { text: "74 Worker 与队列", link: guide("74-workers-queues") },
            { text: "75 React UI", link: guide("75-react-ui") },
            { text: "76 MCP Server", link: guide("76-mcp-server") },
            { text: "77 部署与运维", link: guide("77-deploy-packaging") },
            { text: "78 Run 生命周期", link: guide("78-run-lifecycle") },
            { text: "79 流与背压", link: guide("79-streams-backpressure") }
          ]
        },
        {
          text: "实战",
          collapsed: false,
          items: [
            { text: "80 迷你 Agent", link: guide("80-mini-agent") },
            { text: "81 自定义工具", link: guide("81-pi-custom-tool") },
            { text: "82 写扩展", link: guide("82-pi-extension") },
            { text: "83 MCP Bridge", link: guide("83-mcp-bridge") },
            { text: "84 全栈 Agent", link: guide("84-fullstack-agent") },
            { text: "85 调试排查", link: guide("85-debugging") },
            { text: "86 源码阅读地图", link: guide("86-source-reading-map") },
            { text: "87 分级练习", link: guide("87-exercises") },
            { text: "88 JSONL CLI Agent", link: guide("88-cli-jsonl-agent") },
            { text: "89 HTTP + SSE Agent", link: guide("89-http-agent-server") }
          ]
        },
        {
          text: "附录",
          collapsed: true,
          items: [
            { text: "90 术语表", link: guide("90-glossary") },
            { text: "91 命令速查", link: guide("91-commands") },
            { text: "92 常见问题", link: guide("92-faq") },
            { text: "93 主题索引", link: guide("93-index") }
          ]
        }
      ],
      search: {
        provider: "local",
        options: {
          translations: {
            button: {
              buttonText: "搜索",
              buttonAriaLabel: "搜索文档"
            },
            modal: {
              noResultsText: "没有找到结果",
              resetButtonTitle: "清除查询",
              footer: {
                selectText: "选择",
                navigateText: "切换",
                closeText: "关闭"
              }
            }
          }
        }
      },
      outline: {
        level: [2, 3],
        label: "本页目录"
      },
      docFooter: {
        prev: "上一章",
        next: "下一章"
      },
      darkModeSwitchLabel: "主题",
      sidebarMenuLabel: "目录",
      returnToTopLabel: "回到顶部",
      lastUpdated: {
        text: "最后更新于",
        formatOptions: { dateStyle: "medium", timeStyle: "short" }
      },
      footer: {
        message: "基于 Pi 源码与公开文档整理",
        copyright: "用于学习与工程参考"
      }
    }
});
