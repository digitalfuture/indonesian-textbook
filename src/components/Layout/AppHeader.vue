<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted } from "vue";
import { useRouter, useRoute } from "vue-router";
import { useTheme } from "../../composables/useTheme";
import { useSound } from "../../composables/useSound";
import { useSpeech } from "../../composables/useSpeech";
import { useLanguageStore } from "../../stores/language";
import { useProgressStore } from "../../stores/progress";
import { useAIStore } from "../../stores/ai";
import LanguageSwitcher from "./LanguageSwitcher.vue";
import AuthButton from "./AuthButton.vue";
import CountryFlag from "../common/CountryFlag.vue";

const props = defineProps<{
  drawerVisible: boolean;
}>();

const emit = defineEmits<{
  (e: "toggle-drawer"): void;
}>();

const router = useRouter();
const route = useRoute();
const { theme, toggleTheme } = useTheme();
const { isSoundEnabled, toggleSound } = useSound();
const { speechRate, cycleSpeechRate } = useSpeech();
const langStore = useLanguageStore();
const progressStore = useProgressStore();
const aiStore = useAIStore();

const navItems = computed(() => {
  const items = [
    { labelKey: "nav.course", icon: "pi pi-compass", path: "", matchPrefix: ["/lessons", "/lesson"] },
    { labelKey: "nav.exercises", icon: "pi pi-bolt", path: "/exercises", matchPrefix: ["/exercises"] },
    { labelKey: "nav.dictionary", icon: "pi pi-book", path: "/dictionary", matchPrefix: ["/dictionary"] },
    { labelKey: "nav.grammar", icon: "pi pi-table", path: "/grammar", matchPrefix: ["/grammar"] },
    { labelKey: "nav.phrasebook", icon: "pi pi-comments", path: "/phrasebook", matchPrefix: ["/phrasebook"] },
    { labelKey: "nav.progress", icon: "pi pi-chart-line", path: "/progress", matchPrefix: ["/progress"] },
  ];
  if (aiStore.isSupported) {
    items.push({ labelKey: "nav.aiChat", icon: "pi pi-sparkles", path: "/ai-chat", matchPrefix: ["/ai-chat"] });
  }
  return items;
});

const isHidden = ref(false);
const isScrolled = ref(false);
let lastScrollY = 0;
let lastDocHeight = 0;
let lastLayoutShrinkAt = 0;
let resizeObserver: ResizeObserver | null = null;

function onScroll() {
  const y = window.scrollY || document.documentElement.scrollTop || 0;
  const docHeight = document.documentElement.scrollHeight;
  const delta = y - lastScrollY;
  const now = performance.now();

  if (docHeight < lastDocHeight - 4) {
    lastLayoutShrinkAt = now;
  }
  const recentShrink = now - lastLayoutShrinkAt < 300;
  isScrolled.value = y > 12;

  if (y <= 16 || props.drawerVisible) {
    isHidden.value = false;
  } else if (delta > 8 && y > 48) {
    isHidden.value = true;
  } else if (delta < -10 && !recentShrink) {
    isHidden.value = false;
  }

  lastScrollY = Math.max(0, y);
  lastDocHeight = docHeight;
}

watch(
  () => [route.fullPath, props.drawerVisible],
  () => {
    isHidden.value = false;
  },
);

function onProgrammaticScroll(e: Event) {
  // Ignore smooth programmatic card alignment scrolls so sticky header never pops over the active card
  lastLayoutShrinkAt = performance.now() + 450;
  const detail = (e as CustomEvent<{ hideHeader?: boolean }>).detail;
  if (detail?.hideHeader && !props.drawerVisible) {
    isHidden.value = true;
  }
}

onMounted(async () => {
  lastScrollY = window.scrollY || 0;
  lastDocHeight = document.documentElement.scrollHeight;
  isScrolled.value = lastScrollY > 12;
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("app:programmatic-scroll", onProgrammaticScroll);
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      const h = document.documentElement.scrollHeight;
      if (h < lastDocHeight - 4) {
        lastLayoutShrinkAt = performance.now();
      }
      lastDocHeight = h;
    });
    resizeObserver.observe(document.body);
  }
  await aiStore.initialize();
});

onUnmounted(() => {
  window.removeEventListener("scroll", onScroll);
  window.removeEventListener("app:programmatic-scroll", onProgrammaticScroll);
  resizeObserver?.disconnect();
  resizeObserver = null;
});

function isActive(item: { path: string; matchPrefix: string[] }): boolean {
  const base = `/${langStore.interfaceLang}/${langStore.targetLang}`;
  const current = route.path;
  if (item.path === "") {
    if (current === base || current === base + "/") return true;
    return item.matchPrefix.some((p) => current === base + p || current.startsWith(base + p + "/"));
  }
  return current === base + item.path || current.startsWith(base + item.path + "/");
}

function navigate(path: string) {
  router.push(`/${langStore.interfaceLang}/${langStore.targetLang}${path}`);
}
</script>

<template>
  <header
    class="app-header"
    :class="{ 'is-hidden': isHidden, 'is-scrolled': isScrolled }"
  >
    <div class="header-inner">
      <div class="header-left">
        <button
          class="icon-btn hamburger-btn"
          :aria-label="$t('header.menu')"
          @click="emit('toggle-drawer')"
        >
          <i class="pi pi-bars"></i>
        </button>

        <button
          class="logo"
          :aria-label="$t('header.logo.' + langStore.targetLang)"
          @click="navigate('')"
          type="button"
        >
          <CountryFlag :lang="langStore.targetLang" size="sm" />
          <span class="logo-text">{{ $t('header.logo.' + langStore.targetLang) }}</span>
        </button>
      </div>

      <nav class="desktop-nav" aria-label="Main navigation">
        <button
          v-for="item in navItems"
          :key="item.path"
          class="nav-link"
          :class="{ active: isActive(item) }"
          @click="navigate(item.path)"
          type="button"
        >
          <i :class="item.icon"></i>
          <span>{{ $t(item.labelKey) }}</span>
        </button>
      </nav>

      <div class="header-end">
        <button
          v-if="progressStore.streakDays > 0"
          class="streak-pill"
          @click="navigate('/progress')"
          :title="$t('progress.stats.streakDays')"
          type="button"
        >
          <span class="streak-flame">🔥</span>
          <span>{{ progressStore.streakDays }}</span>
        </button>

        <LanguageSwitcher />

        <button
          v-if="isSoundEnabled"
          class="speed-pill"
          :aria-label="$t('sound.speed')"
          v-tooltip.bottom="$t('sound.speedTooltip')"
          @click="cycleSpeechRate"
          type="button"
        >
          {{ speechRate }}×
        </button>

        <button
          class="icon-btn sound-toggle-btn"
          :aria-label="$t(isSoundEnabled ? 'sound.mute' : 'sound.unmute')"
          v-tooltip.bottom="$t(isSoundEnabled ? 'sound.mute' : 'sound.unmute')"
          @click="toggleSound"
          type="button"
        >
          <i :class="isSoundEnabled ? 'pi pi-volume-up' : 'pi pi-volume-off'"></i>
        </button>

        <button
          class="icon-btn"
          :aria-label="$t(theme === 'dark' ? 'theme.light' : 'theme.dark')"
          v-tooltip.bottom="$t(theme === 'dark' ? 'theme.light' : 'theme.dark')"
          @click="toggleTheme"
          type="button"
        >
          <i :class="theme === 'dark' ? 'pi pi-sun' : 'pi pi-moon'"></i>
        </button>

        <AuthButton />
      </div>
    </div>
  </header>
</template>

<style scoped>
.app-header {
  position: sticky;
  top: 0;
  z-index: 100;
  background: var(--bg-glass);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--border);
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.2s ease;
  will-change: transform;
}

.app-header.is-scrolled {
  box-shadow: var(--shadow-sm);
}

.app-header.is-hidden {
  transform: translateY(-100%);
  pointer-events: none;
}

.header-inner {
  max-width: 1320px;
  width: 100%;
  box-sizing: border-box;
  margin: 0 auto;
  padding: 0.6rem 1.15rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
  flex-shrink: 0;
}

.logo {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  background: none;
  border: none;
  cursor: pointer;
  padding: 0.25rem 0.3rem;
  border-radius: var(--radius-sm);
  color: var(--text-h);
  transition: opacity 0.18s ease;
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
}

.logo:hover {
  opacity: 0.85;
}

.logo-text {
  font-family: var(--font-display);
  font-size: 0.94rem;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  letter-spacing: -0.02em;
}

.desktop-nav {
  display: none;
  align-items: center;
  gap: 0.15rem;
  padding: 0.2rem;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: 999px;
  flex-shrink: 0;
}

.nav-link {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.38rem 0.7rem;
  border: none;
  background: transparent;
  color: var(--text);
  font-size: 0.84rem;
  font-weight: 500;
  border-radius: 999px;
  cursor: pointer;
  transition: all 0.18s ease;
  white-space: nowrap;
}

.nav-link:hover {
  color: var(--text-h);
  background: var(--bg-card);
}

.nav-link.active {
  background: var(--primary-solid);
  color: var(--primary-on-solid);
  font-weight: 600;
  box-shadow: 0 2px 8px rgba(79, 70, 229, 0.3);
}

.nav-link i {
  font-size: 0.84rem;
}

.header-end {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  flex-shrink: 0;
}

.streak-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.28rem 0.6rem;
  border-radius: 999px;
  border: 1px solid rgba(217, 119, 6, 0.3);
  background: var(--warning-soft);
  color: var(--warning);
  font-size: 0.8rem;
  font-weight: 700;
  cursor: pointer;
  transition: transform 0.15s ease;
}

.streak-pill:hover {
  transform: translateY(-1px);
}

.streak-flame {
  font-size: 0.85rem;
  line-height: 1;
}

.speed-pill {
  height: 30px;
  padding: 0 0.5rem;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 0.74rem;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.16s ease;
}

.speed-pill:hover {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--primary-soft);
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 999px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text);
  cursor: pointer;
  transition: all 0.18s ease;
  font-size: 0.98rem;
}

.icon-btn:hover {
  background: var(--bg-subtle);
  color: var(--text-h);
  border-color: var(--border);
}

@media (min-width: 1120px) {
  .hamburger-btn {
    display: none;
  }

  .header-left {
    flex-shrink: 1;
    overflow: hidden;
  }

  .desktop-nav {
    display: flex;
  }
}

@media (max-width: 1340px) and (min-width: 1120px) {
  .nav-link {
    padding: 0.36rem 0.56rem;
    font-size: 0.81rem;
  }

  .nav-link i {
    display: none;
  }

  .header-end {
    gap: 0.28rem;
  }
}

@media (max-width: 640px) {
  .speed-pill,
  .sound-toggle-btn {
    display: none;
  }

  .logo-text {
    display: none;
  }

  .header-inner {
    padding: 0.5rem 0.65rem;
    gap: 0.35rem;
  }

  .header-end {
    gap: 0.28rem;
  }

  .streak-pill {
    padding: 0.22rem 0.48rem;
    font-size: 0.76rem;
  }

  .icon-btn {
    width: 32px;
    height: 32px;
    font-size: 0.94rem;
  }
}
</style>
