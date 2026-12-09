<script setup lang="ts">
import { ref, computed, watch, onMounted } from "vue";
import { useRouter, useRoute } from "vue-router";
import { useTheme } from "../../composables/useTheme";
import { useSound } from "../../composables/useSound";
import { useSpeech } from "../../composables/useSpeech";
import { useLanguageStore } from "../../stores/language";
import { useProgressStore } from "../../stores/progress";
import { useAuthStore } from "../../stores/auth";
import { useAIStore } from "../../stores/ai";
import CountryFlag from "../common/CountryFlag.vue";

const props = defineProps<{
  visible: boolean;
}>();

const emit = defineEmits<{
  (e: "update:visible", value: boolean): void;
}>();

const router = useRouter();
const route = useRoute();
const { theme, toggleTheme } = useTheme();
const { isSoundEnabled, toggleSound } = useSound();
const { speechRate, cycleSpeechRate } = useSpeech();
const langStore = useLanguageStore();
const progressStore = useProgressStore();
const authStore = useAuthStore();
const aiStore = useAIStore();

const drawerVisible = ref(false);

watch(
  () => props.visible,
  (val) => {
    drawerVisible.value = val;
  },
  { immediate: true },
);

watch(drawerVisible, (val) => {
  emit("update:visible", val);
});

const menuItems = computed(() => {
  const items = [
    { key: "course", labelKey: "nav.course", icon: "pi pi-compass", path: "", matchPrefix: ["/lessons", "/lesson"] },
    { key: "exercises", labelKey: "nav.exercises", icon: "pi pi-bolt", path: "/exercises", matchPrefix: ["/exercises"] },
    { key: "dictionary", labelKey: "nav.dictionary", icon: "pi pi-book", path: "/dictionary", matchPrefix: ["/dictionary"] },
    { key: "grammar", labelKey: "nav.grammar", icon: "pi pi-table", path: "/grammar", matchPrefix: ["/grammar"] },
    { key: "phrasebook", labelKey: "nav.phrasebook", icon: "pi pi-comments", path: "/phrasebook", matchPrefix: ["/phrasebook"] },
    { key: "progress", labelKey: "nav.progress", icon: "pi pi-chart-line", path: "/progress", matchPrefix: ["/progress"] },
  ];
  if (aiStore.isSupported) {
    items.push({ key: "ai-chat", labelKey: "nav.aiChat", icon: "pi pi-sparkles", path: "/ai-chat", matchPrefix: ["/ai-chat"] });
  }
  return items;
});

const stats = computed(() => progressStore.getLearningStats());

onMounted(async () => {
  await aiStore.initialize();
});

function isItemActive(item: { path: string; matchPrefix: string[] }): boolean {
  const base = `/${langStore.interfaceLang}/${langStore.targetLang}`;
  const current = route.path;
  if (item.path === "") {
    if (current === base || current === base + "/") return true;
    return item.matchPrefix.some((p) => current === base + p || current.startsWith(base + p + "/"));
  }
  return current === base + item.path || current.startsWith(base + item.path + "/");
}

function onMenuClick(path: string) {
  router.push(`/${langStore.interfaceLang}/${langStore.targetLang}${path}`);
  drawerVisible.value = false;
}
</script>

<template>
  <PDrawer
    v-model:visible="drawerVisible"
    header=" "
    position="left"
    :dismissable="true"
    :show-close-icon="true"
    class="app-drawer"
  >
    <template #header>
      <div class="drawer-header">
        <CountryFlag :lang="langStore.targetLang" size="sm" />
        <span class="drawer-title">{{ $t('sidebar.title.' + langStore.targetLang) }}</span>
      </div>
    </template>

    <div class="drawer-body">
      <div class="drawer-progress-card">
        <div class="drawer-progress-top">
          <span>{{ $t('home.dashboard.courseProgress') }}</span>
          <strong>{{ Math.round(stats.lessonProgress) }}%</strong>
        </div>
        <div class="progress">
          <div class="progress-bar" :style="{ width: Math.min(100, stats.lessonProgress) + '%' }"></div>
        </div>
        <div class="drawer-progress-meta">
          <span>🔥 {{ stats.streakDays }}</span>
          <span>⭐ {{ stats.totalPoints }}</span>
        </div>
      </div>

      <nav class="menu-section">
        <button
          v-for="item in menuItems"
          :key="item.key"
          class="drawer-menu-item"
          :class="{ active: isItemActive(item) }"
          @click="onMenuClick(item.path)"
          type="button"
        >
          <i :class="item.icon"></i>
          <span>{{ $t(item.labelKey) }}</span>
        </button>
      </nav>

      <div class="drawer-footer-section">
        <button
          v-if="!authStore.isAuthenticated"
          class="drawer-google-btn"
          :disabled="authStore.isLoading"
          @click="authStore.signInWithGoogle()"
          type="button"
        >
          <svg class="drawer-google-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
            <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
            <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
          </svg>
          <span>{{ $t('auth.signInWithGoogle') }}</span>
        </button>
        <div v-else class="drawer-user-row">
          <div class="drawer-user-info">
            <img
              v-if="authStore.user?.photoURL"
              :src="authStore.user.photoURL"
              alt=""
              class="drawer-user-avatar"
              referrerpolicy="no-referrer"
            />
            <div class="drawer-user-text">
              <strong>{{ authStore.user?.displayName || 'Google' }}</strong>
              <span>{{ $t('auth.status.' + authStore.syncStatus) }}</span>
            </div>
          </div>
          <button
            class="drawer-signout-btn"
            :title="$t('auth.signOut')"
            @click="authStore.signOut()"
            type="button"
          >
            <i class="pi pi-sign-out"></i>
          </button>
        </div>
        <button class="drawer-action-toggle" @click="toggleSound" type="button">
          <i :class="isSoundEnabled ? 'pi pi-volume-up' : 'pi pi-volume-off'"></i>
          <span>{{ $t(isSoundEnabled ? 'sound.enabled' : 'sound.disabled') }}</span>
        </button>
        <button v-if="isSoundEnabled" class="drawer-action-toggle" @click="cycleSpeechRate" type="button">
          <i class="pi pi-gauge"></i>
          <span>{{ $t('sound.speed') }}: {{ speechRate }}×</span>
        </button>
        <button class="drawer-action-toggle" @click="toggleTheme" type="button">
          <i :class="theme === 'dark' ? 'pi pi-sun' : 'pi pi-moon'"></i>
          <span>{{ $t(theme === 'dark' ? 'theme.light' : 'theme.dark') }}</span>
        </button>
      </div>
    </div>
  </PDrawer>
</template>

<style scoped>
.app-drawer :deep(.p-drawer) {
  width: 300px;
  max-width: 85vw;
}

.drawer-header {
  display: flex;
  align-items: center;
  gap: 0.6rem;
}

.drawer-title {
  font-family: var(--font-display);
  font-size: 1rem;
  font-weight: 700;
  color: var(--text-h);
}

.drawer-body {
  display: flex;
  flex-direction: column;
  height: 100%;
  gap: 1rem;
}

.drawer-progress-card {
  padding: 0.9rem 1rem;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.drawer-progress-top {
  display: flex;
  justify-content: space-between;
  font-size: 0.85rem;
  color: var(--text);
}

.drawer-progress-top strong {
  color: var(--primary);
}

.drawer-progress-meta {
  display: flex;
  justify-content: space-between;
  font-size: 0.82rem;
  color: var(--muted);
  font-weight: 600;
}

.menu-section {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.drawer-menu-item {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.72rem 0.95rem;
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: all 0.16s ease;
  color: var(--text);
  background: transparent;
  border: none;
  font-size: 0.95rem;
  font-weight: 500;
  text-align: left;
  width: 100%;
}

.drawer-menu-item:hover {
  background: var(--bg-subtle);
  color: var(--text-h);
}

.drawer-menu-item.active {
  background: var(--primary-solid);
  color: var(--primary-on-solid);
  font-weight: 600;
}

.drawer-menu-item i {
  font-size: 1.05rem;
  width: 1.3rem;
  text-align: center;
}

.drawer-footer-section {
  border-top: 1px solid var(--border);
  padding-top: 0.75rem;
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.drawer-action-toggle {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.7rem 0.95rem;
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: all 0.15s ease;
  color: var(--text);
  background: transparent;
  border: none;
  font-size: 0.92rem;
  width: 100%;
  text-align: left;
}

.drawer-action-toggle:hover {
  background: var(--bg-subtle);
  color: var(--text-h);
}

.drawer-action-toggle i {
  font-size: 1.05rem;
  width: 1.3rem;
  text-align: center;
}

.drawer-google-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.55rem;
  width: 100%;
  padding: 0.65rem 0.9rem;
  margin-bottom: 0.35rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-h);
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}

.drawer-google-btn:hover:not(:disabled) {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--primary-soft);
}

.drawer-google-icon {
  width: 16px;
  height: 16px;
}

.drawer-user-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.55rem 0.7rem;
  margin-bottom: 0.35rem;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
}

.drawer-user-info {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
}

.drawer-user-avatar {
  width: 30px;
  height: 30px;
  border-radius: 999px;
  object-fit: cover;
  flex-shrink: 0;
}

.drawer-user-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.drawer-user-text strong {
  font-size: 0.84rem;
  color: var(--text-h);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.drawer-user-text span {
  font-size: 0.74rem;
  color: var(--success);
}

.drawer-signout-btn {
  width: 30px;
  height: 30px;
  border-radius: 999px;
  border: none;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.drawer-signout-btn:hover {
  background: rgba(220, 38, 38, 0.1);
  color: #dc2626;
}
</style>
