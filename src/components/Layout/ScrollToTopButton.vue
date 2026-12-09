<script setup lang="ts">
import { ref, onMounted, onUnmounted } from "vue";

const visible = ref(false);
let lastScrollY = 0;
let ticking = false;

const SHOW_AFTER_Y = 260;
const HIDE_NEAR_TOP_Y = 140;
const DIRECTION_THRESHOLD = 10;

function updateVisibility() {
  ticking = false;
  const currentY = window.scrollY || document.documentElement.scrollTop || 0;
  const delta = currentY - lastScrollY;

  if (currentY <= HIDE_NEAR_TOP_Y) {
    visible.value = false;
    lastScrollY = currentY;
    return;
  }

  if (delta <= -DIRECTION_THRESHOLD && currentY > SHOW_AFTER_Y) {
    // Scrolling up while sufficiently down the page -> fade in
    visible.value = true;
    lastScrollY = currentY;
  } else if (delta >= DIRECTION_THRESHOLD) {
    // Scrolling down -> fade out
    visible.value = false;
    lastScrollY = currentY;
  }
}

function onScroll() {
  if (!ticking) {
    ticking = true;
    window.requestAnimationFrame(updateVisibility);
  }
}

function scrollToTop() {
  visible.value = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

onMounted(() => {
  lastScrollY = window.scrollY || 0;
  window.addEventListener("scroll", onScroll, { passive: true });
});

onUnmounted(() => {
  window.removeEventListener("scroll", onScroll);
});
</script>

<template>
  <Transition name="scroll-top-fade">
    <button
      v-if="visible"
      class="scroll-top-btn"
      type="button"
      aria-label="Scroll to top"
      @click="scrollToTop"
    >
      <i class="pi pi-arrow-up"></i>
    </button>
  </Transition>
</template>

<style scoped>
.scroll-top-btn {
  position: fixed;
  right: 1.5rem;
  bottom: 1.75rem;
  z-index: 90;
  width: 46px;
  height: 46px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-glass);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: var(--text-h);
  box-shadow: var(--shadow);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 1.05rem;
  transition:
    background 0.18s ease,
    color 0.18s ease,
    border-color 0.18s ease,
    transform 0.18s ease,
    box-shadow 0.18s ease;
}

.scroll-top-btn:hover {
  background: var(--primary-solid);
  color: var(--primary-on-solid);
  border-color: var(--primary-solid);
  transform: translateY(-2px);
  box-shadow: 0 8px 22px rgba(79, 70, 229, 0.35);
}

.scroll-top-btn:active {
  transform: scale(0.94);
}

.scroll-top-fade-enter-active,
.scroll-top-fade-leave-active {
  transition:
    opacity 0.28s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
}

.scroll-top-fade-enter-from,
.scroll-top-fade-leave-to {
  opacity: 0;
  transform: translateY(10px) scale(0.88);
}

@media (max-width: 768px) {
  .scroll-top-btn {
    right: 1rem;
    bottom: calc(5.2rem + env(safe-area-inset-bottom, 0px));
    width: 44px;
    height: 44px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .scroll-top-fade-enter-active,
  .scroll-top-fade-leave-active {
    transition: opacity 0.15s ease;
  }

  .scroll-top-fade-enter-from,
  .scroll-top-fade-leave-to {
    transform: none;
  }
}
</style>
