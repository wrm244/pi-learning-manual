<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useData } from "vitepress";
import mermaidOptions from "../../mermaid-options";

const props = defineProps<{
  graph: string;
  id: string;
}>();

const { isDark } = useData();
const svg = ref("");
const failed = ref(false);
const root = ref<HTMLElement | null>(null);
const source = computed(() => {
  try {
    return decodeURIComponent(props.graph);
  } catch {
    return props.graph;
  }
});

let observer: IntersectionObserver | null = null;
let renderCounter = 0;

const draw = async (): Promise<void> => {
  try {
    const { default: mermaid } = await import("mermaid");

    mermaid.initialize({
      ...mermaidOptions,
      startOnLoad: false,
      securityLevel: "loose",
      theme: isDark.value ? "dark" : mermaidOptions.theme
    });

    const result = await mermaid.render(
      `mermaid-render-${props.id}-${renderCounter++}`,
      source.value
    );

    svg.value = result.svg;
    failed.value = false;
  } catch (error) {
    failed.value = true;
    console.error("[mermaid] 图表渲染失败", props.id, error);
  }
};

onMounted(() => {
  if (!root.value) {
    return;
  }

  if (typeof IntersectionObserver === "undefined") {
    void draw();
    return;
  }

  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer?.disconnect();
        observer = null;
        void draw();
      }
    },
    { rootMargin: "400px 0px" }
  );
  observer.observe(root.value);
});

onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
});

watch(isDark, () => {
  if (svg.value || failed.value) {
    void draw();
  }
});
</script>

<template>
  <div ref="root" class="mermaid" :data-mermaid-id="props.id">
    <div v-if="svg" class="mermaid-diagram" v-html="svg" />
    <pre v-else-if="failed" class="mermaid-source">{{ source }}</pre>
    <p v-else class="mermaid-pending" aria-hidden="true">图表加载中……</p>
  </div>
</template>

<style scoped>
.mermaid {
  margin: 28px 0;
  padding: 24px 18px;
  overflow-x: auto;
  border: 1px solid var(--vp-c-divider);
  border-left: 3px solid var(--vp-c-brand-1);
  background: var(--vp-c-bg-soft);
}

.mermaid-diagram {
  display: flex;
  justify-content: center;
}

.mermaid-diagram :deep(svg) {
  max-width: 100%;
  height: auto;
  margin: 0 auto;
}

.mermaid-pending {
  margin: 0;
  color: var(--vp-c-text-3);
  font-size: 13px;
  text-align: center;
}

.mermaid-source {
  margin: 0;
  overflow-x: auto;
  color: var(--vp-c-text-2);
  font-size: 12.5px;
  line-height: 1.6;
}

@media (max-width: 640px) {
  .mermaid {
    padding: 16px 10px;
  }
}
</style>
