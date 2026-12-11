<script setup lang="ts">
import { computed } from "vue";
import { useData, useRoute, withBase } from "vitepress";

interface DirectoryItem {
  text?: string;
  link?: string;
}

interface DirectoryGroup {
  text?: string;
  collapsed?: boolean;
  items?: DirectoryItem[];
}

const props = withDefaults(
  defineProps<{
    expandAll?: boolean;
    label?: string;
  }>(),
  {
    expandAll: false,
    label: "章节目录"
  }
);

const { theme } = useData();
const route = useRoute();

const groups = computed<DirectoryGroup[]>(() => {
  const sidebar = theme.value.sidebar;
  return Array.isArray(sidebar) ? (sidebar as DirectoryGroup[]) : [];
});

function normalize(path: string): string {
  return path.replace(/\.html$/, "").replace(/\/+$/, "");
}

function isActive(link?: string): boolean {
  if (!link) {
    return false;
  }

  return normalize(withBase(link)) === normalize(route.path);
}

function isActiveGroup(group: DirectoryGroup): boolean {
  return (group.items ?? []).some((item) => isActive(item.link));
}

const currentGroupIndex = computed(() =>
  groups.value.findIndex((group) => isActiveGroup(group))
);
</script>

<template>
  <nav v-if="groups.length" class="docs-directory" :aria-label="props.label">
    <details
      v-for="(group, index) in groups"
      :key="group.text ?? index"
      class="docs-directory-group"
      :open="props.expandAll || index === currentGroupIndex || group.collapsed === false"
    >
      <summary class="docs-directory-summary">
        <span class="docs-directory-title">{{ group.text }}</span>
        <span class="docs-directory-count">{{ group.items?.length ?? 0 }}</span>
      </summary>
      <ul class="docs-directory-list">
        <li v-for="item in group.items ?? []" :key="item.link ?? item.text">
          <a
            :href="withBase(item.link ?? '/')"
            class="docs-directory-link"
            :class="{ 'is-active': isActive(item.link) }"
            :aria-current="isActive(item.link) ? 'page' : undefined"
            >{{ item.text }}</a
          >
        </li>
      </ul>
    </details>
  </nav>
</template>

<style scoped>
.docs-directory {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.docs-directory-group {
  border-radius: 8px;
}

.docs-directory-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 40px;
  padding: 8px 10px;
  color: var(--vp-c-text-1);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
  cursor: pointer;
  list-style: none;
  border-radius: 8px;
}

.docs-directory-summary::-webkit-details-marker {
  display: none;
}

.docs-directory-summary::before {
  content: "";
  flex: none;
  width: 6px;
  height: 6px;
  margin-right: 2px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(-45deg);
  transition: transform 0.2s ease;
}

.docs-directory-group[open] > .docs-directory-summary::before {
  transform: rotate(45deg);
}

.docs-directory-summary:hover,
.docs-directory-summary:focus-visible {
  background: var(--vp-c-default-soft);
}

.docs-directory-title {
  flex: 1;
}

.docs-directory-count {
  color: var(--vp-c-text-3);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.docs-directory-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin: 0;
  padding: 2px 0 8px;
  list-style: none;
}

.docs-directory-link {
  display: block;
  padding: 7px 10px 7px 22px;
  color: var(--vp-c-text-2);
  font-size: 13.5px;
  line-height: 1.45;
  text-decoration: none;
  border-radius: 6px;
}

.docs-directory-link:hover,
.docs-directory-link:focus-visible {
  color: var(--vp-c-text-1);
  background: var(--vp-c-default-soft);
}

.docs-directory-link.is-active {
  color: var(--vp-c-brand-1);
  font-weight: 600;
  background: var(--vp-c-brand-soft);
}
</style>
