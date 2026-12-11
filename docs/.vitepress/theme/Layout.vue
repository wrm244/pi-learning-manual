<script setup lang="ts">
import { useRoute } from "vitepress";
import DefaultTheme from "vitepress/theme";
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import DocsDirectory from "./components/DocsDirectory.vue";
const { Layout } = DefaultTheme;
const route = useRoute();


/* ---- 阅读进度 ---------------------------------------------------------- */

const progress = ref(0);
let scrollTicking = false;

function updateProgress(): void {
  scrollTicking = false;
  const max = document.documentElement.scrollHeight - window.innerHeight;
  progress.value = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
}

function onScroll(): void {
  if (scrollTicking) return;
  scrollTicking = true;
  requestAnimationFrame(updateProgress);
}

/* ---- 本章目标：勾选状态保存在浏览器里 ---------------------------------- */

const GOAL_STORAGE_KEY = "pi-manual:goals";
const LAST_CHAPTER_KEY = "pi-manual:last-chapter";

type GoalMap = Record<string, boolean>;

function loadGoals(): GoalMap {
  try {
    return JSON.parse(localStorage.getItem(GOAL_STORAGE_KEY) ?? "{}") as GoalMap;
  } catch {
    return {};
  }
}

function saveGoals(goals: GoalMap): void {
  try {
    localStorage.setItem(GOAL_STORAGE_KEY, JSON.stringify(goals));
  } catch {
    // 隐私模式下 localStorage 不可写：勾选只在本次会话内有效。
  }
}

/* ---- 记住上次读到的章节，首页直接续读 ---------------------------------- */
function rememberChapter(): void {
  if (!route.path.startsWith("/guide/") || route.path === "/guide/") return;
  const title =
    document.querySelector(".chapter-title")?.textContent?.trim() ??
    document.title.replace(/\s*\|\s*Pi Agent 学习手册$/, "");
  if (!title) return;
  try {
    localStorage.setItem(
      LAST_CHAPTER_KEY,
      JSON.stringify({ path: route.path, title })
    );
  } catch {
    // 隐私模式下不记录，不影响阅读。
  }
}

function setupGoalChecks(): void {
  const goals = loadGoals();

  document.querySelectorAll<HTMLLIElement>(".study--goal li").forEach((item, index) => {
    const key = `${location.pathname}#${index}`;
    if (item.querySelector(".goal-check")) return;
    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "goal-check";
    check.checked = goals[key] === true;
    check.setAttribute("aria-label", `已完成：${item.textContent?.trim() ?? ""}`);
    item.classList.toggle("is-done", check.checked);
    item.prepend(check);

    const toggle = (): void => {
      const latest = loadGoals();
      if (check.checked) latest[key] = true;
      else delete latest[key];
      saveGoals(latest);
      item.classList.toggle("is-done", check.checked);
    };

    check.addEventListener("change", toggle);
    item.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      if (target === check || target.closest("a")) return;
      check.click();
    });
  });
}

/* ---- 自测答案：默认收起，可选一次性展开 -------------------------------- */

function setupQuizAnswers(): void {
  document.querySelectorAll<HTMLElement>(".study--quiz").forEach((quiz) => {
    const answers = Array.from(quiz.querySelectorAll<HTMLDetailsElement>("details"));
    const heading = Array.from(quiz.querySelectorAll("h3")).find(
      (element) => element.textContent?.trim() === "参考答案"
    );

    if (answers.length === 0 || !heading || quiz.querySelector(".quiz-toggle")) {
      return;
    }

    const label = `展开全部 ${answers.length} 条答案`;
    const toggle = document.createElement("button");

    toggle.type = "button";
    toggle.className = "quiz-toggle";
    toggle.textContent = label;
    toggle.setAttribute("aria-expanded", "false");

    toggle.addEventListener("click", () => {
      const expand = answers.some((answer) => !answer.open);

      for (const answer of answers) {
        answer.open = expand;
      }

      toggle.textContent = expand ? "收起全部答案" : label;
      toggle.setAttribute("aria-expanded", String(expand));
    });

    heading.insertAdjacentElement("afterend", toggle);
  });
}
let sidebarObserver: MutationObserver | null = null;

function scrollActiveItemIntoView(): void {
  const sidebar = document.querySelector<HTMLElement>(".VPSidebar");
  const active = document.querySelector<HTMLElement>(
    ".VPSidebarItem.is-active > .item"
  );

  if (!sidebar || !active) {
    return;
  }

  const sidebarRect = sidebar.getBoundingClientRect();
  const activeRect = active.getBoundingClientRect();
  const margin = 80;
  const visible =
    activeRect.top >= sidebarRect.top + margin &&
    activeRect.bottom <= sidebarRect.bottom + margin;

  if (!visible) {
    active.scrollIntoView({ block: "center" });
  }
}

function revealActiveSidebarItem(delay = 0): void {
  if (typeof window === "undefined") {
    return;
  }

  void nextTick(() => {
    requestAnimationFrame(() => {
      if (delay > 0) {
        window.setTimeout(scrollActiveItemIntoView, delay);
        return;
      }

      scrollActiveItemIntoView();
    });
  });
}

watch(
  () => route.path,
  () => {
    revealActiveSidebarItem();
    // 换页后正文才渲染完，下一帧再接管进度条和目标清单。
    void nextTick(() => {
      requestAnimationFrame(() => {
        updateProgress();
        setupGoalChecks();
        setupQuizAnswers();
        rememberChapter();
      });
    });
  },
  { flush: "post" }
);

onMounted(() => {
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  revealActiveSidebarItem();
  updateProgress();
  setupGoalChecks();
  setupQuizAnswers();
  rememberChapter();
  const sidebar = document.querySelector<HTMLElement>(".VPSidebar");

  if (!sidebar || typeof MutationObserver === "undefined") {
    return;
  }

  // 移动端侧栏是抽屉：打开时把当前章节滚到可视区，否则用户要在长长的
  // 目录里自己找位置。
  let wasOpen = sidebar.classList.contains("open");
  sidebarObserver = new MutationObserver(() => {
    const isOpen = sidebar.classList.contains("open");

    if (isOpen && !wasOpen) {
      revealActiveSidebarItem(320);
    }

    wasOpen = isOpen;
  });

  sidebarObserver.observe(sidebar, { attributes: true, attributeFilter: ["class"] });
});

onBeforeUnmount(() => {
  window.removeEventListener("scroll", onScroll);
  window.removeEventListener("resize", onScroll);
  sidebarObserver?.disconnect();
  sidebarObserver = null;
});
</script>

<template>
  <Layout>
    <template #layout-top>
      <div
        class="reading-progress"
        :style="{ transform: `scaleX(${progress})` }"
        aria-hidden="true"
      ></div>
    </template>
    <template #nav-screen-content-after>
      <div class="nav-screen-directory">
        <p class="nav-screen-directory-label">章节目录</p>
        <DocsDirectory />
      </div>
    </template>
  </Layout>
</template>

<style scoped>
.nav-screen-directory {
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px solid var(--vp-c-divider);
}

.nav-screen-directory-label {
  margin: 0 0 6px;
  padding: 0 10px;
  color: var(--faint);
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0.02em;
}
</style>
