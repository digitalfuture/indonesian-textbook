<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted, nextTick } from "vue";

const props = withDefaults(
  defineProps<{
    src: string;
    alt: string;
    eager?: boolean;
    rootMargin?: string;
    imgClass?: string;
    width?: number;
    height?: number;
  }>(),
  {
    eager: false,
    rootMargin: "240px 0px",
    imgClass: "",
    width: 560,
    height: 420,
  },
);

const rootEl = ref<HTMLElement | null>(null);
const imgEl = ref<HTMLImageElement | null>(null);
const shouldLoad = ref(props.eager);
const isLoaded = ref(false);
let observer: IntersectionObserver | null = null;

function checkAlreadyComplete() {
  const el = imgEl.value;
  if (el && el.complete && el.naturalWidth > 0) {
    isLoaded.value = true;
  }
}

function handleLoad() {
  isLoaded.value = true;
}

function handleError() {
  isLoaded.value = true;
}

watch(
  () => props.src,
  () => {
    isLoaded.value = false;
    nextTick(checkAlreadyComplete);
  },
);

onMounted(() => {
  if (props.eager || typeof IntersectionObserver === "undefined") {
    shouldLoad.value = true;
    nextTick(checkAlreadyComplete);
    return;
  }

  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        shouldLoad.value = true;
        observer?.disconnect();
        observer = null;
        nextTick(checkAlreadyComplete);
      }
    },
    { rootMargin: props.rootMargin, threshold: 0.01 },
  );

  if (rootEl.value) {
    observer.observe(rootEl.value);
  }
});

onUnmounted(() => {
  observer?.disconnect();
  observer = null;
});
</script>

<template>
  <div ref="rootEl" class="lazy-photo-root" :class="{ 'is-loaded': isLoaded }">
    <div v-if="!isLoaded" class="lazy-photo-skeleton" aria-hidden="true"></div>
    <img
      v-if="shouldLoad && src"
      ref="imgEl"
      :src="src"
      :alt="alt"
      :width="width"
      :height="height"
      :loading="eager ? 'eager' : 'lazy'"
      decoding="async"
      class="lazy-photo-img"
      :class="[imgClass, { 'is-visible': isLoaded }]"
      @load="handleLoad"
      @error="handleError"
    />
  </div>
</template>

<style scoped>
.lazy-photo-root {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--bg-subtle);
}

.lazy-photo-skeleton {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    110deg,
    var(--bg-subtle) 25%,
    color-mix(in srgb, var(--border) 55%, var(--bg-subtle)) 45%,
    var(--bg-subtle) 65%
  );
  background-size: 220% 100%;
  animation: lazy-shimmer 1.35s ease-in-out infinite;
}

@keyframes lazy-shimmer {
  0% {
    background-position: 100% 0;
  }
  100% {
    background-position: -100% 0;
  }
}

.lazy-photo-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  opacity: 0;
  transform: scale(1.025);
  transition:
    opacity 0.42s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.5s cubic-bezier(0.22, 1, 0.36, 1);
  will-change: opacity, transform;
}

.lazy-photo-img.is-visible {
  opacity: 1;
  transform: scale(1);
}

@media (prefers-reduced-motion: reduce) {
  .lazy-photo-skeleton {
    animation: none;
  }
  .lazy-photo-img {
    transform: none;
    transition: opacity 0.15s ease;
  }
}
</style>
