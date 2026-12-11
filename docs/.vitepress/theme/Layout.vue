<script setup lang="ts">
import { useRoute } from "vitepress";
import DefaultTheme from "vitepress/theme";
import { nextTick, watch } from "vue";

const { Layout } = DefaultTheme;
const route = useRoute();

function revealActiveSidebarItem(): void {
  if (
    typeof window === "undefined" ||
    !window.matchMedia("(min-width: 960px)").matches
  ) {
    return;
  }

  void nextTick(() => {
    requestAnimationFrame(() => {
      const sidebar = document.querySelector<HTMLElement>(".VPSidebar");
      const active = document.querySelector<HTMLElement>(".VPSidebarItem.is-active > .item");

      if (!sidebar || !active) {
        return;
      }

      const sidebarRect = sidebar.getBoundingClientRect();
      const activeRect = active.getBoundingClientRect();
      const margin = 80;
      const visible =
        activeRect.top >= sidebarRect.top + margin &&
        activeRect.bottom <= sidebarRect.bottom - margin;

      if (!visible) {
        active.scrollIntoView({ block: "center" });
      }
    });
  });
}

watch(() => route.path, revealActiveSidebarItem, {
  immediate: true,
  flush: "post"
});
</script>

<template>
  <Layout />
</template>
