<script setup lang="ts">
import { useRoute } from "vitepress";
import DefaultTheme from "vitepress/theme";
import { nextTick, onBeforeUnmount, onMounted, watch } from "vue";
import DocsDirectory from "./components/DocsDirectory.vue";

const { Layout } = DefaultTheme;
const route = useRoute();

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

watch(() => route.path, () => revealActiveSidebarItem(), {
  immediate: true,
  flush: "post"
});

onMounted(() => {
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
  sidebarObserver?.disconnect();
  sidebarObserver = null;
});
</script>

<template>
  <Layout>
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
  color: var(--vp-c-text-3);
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
</style>
