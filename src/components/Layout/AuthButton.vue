<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from "vue";
import { useToast } from "primevue/usetoast";
import { useI18n } from "vue-i18n";
import { useAuthStore } from "../../stores/auth";

const authStore = useAuthStore();
const toast = useToast();
const { t } = useI18n();

const menuOpen = ref(false);
const avatarError = ref(false);
const rootRef = ref<HTMLElement | null>(null);

const initials = computed(() => {
  const name = authStore.user?.displayName || authStore.user?.email || "U";
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("");
});

async function handleSignIn() {
  const ok = await authStore.signInWithGoogle();
  if (ok) {
    toast.add({
      severity: "success",
      summary: t("auth.signedInToast"),
      life: 2800,
    });
  } else if (authStore.errorMessage) {
    toast.add({
      severity: "error",
      summary: t("auth.signInErrorToast"),
      life: 3500,
    });
  }
}

async function handleSyncNow() {
  const ok = await authStore.syncNow();
  toast.add({
    severity: ok ? "success" : "error",
    summary: ok ? t("auth.syncSuccessToast") : t("auth.status.error"),
    life: 2500,
  });
}

async function handleSignOut() {
  menuOpen.value = false;
  await authStore.signOut();
  toast.add({
    severity: "info",
    summary: t("auth.signedOutToast"),
    life: 2600,
  });
}

function onDocClick(e: MouseEvent) {
  if (!menuOpen.value) return;
  if (rootRef.value && !rootRef.value.contains(e.target as Node)) {
    menuOpen.value = false;
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === "Escape" && menuOpen.value) {
    menuOpen.value = false;
  }
}

onMounted(() => {
  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onKeyDown);
});

onUnmounted(() => {
  document.removeEventListener("click", onDocClick);
  document.removeEventListener("keydown", onKeyDown);
});
</script>

<template>
  <div ref="rootRef" class="auth-control">
    <button
      v-if="!authStore.isAuthenticated"
      class="google-signin-btn"
      :disabled="authStore.isLoading"
      :aria-label="$t('auth.signInWithGoogle')"
      v-tooltip.bottom="$t('auth.signInWithGoogle')"
      @click="handleSignIn"
      type="button"
    >
      <svg class="google-g-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
        />
        <path
          fill="#FBBC05"
          d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
        />
        <path
          fill="#EA4335"
          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
        />
      </svg>
      <span class="google-btn-label">{{ $t('auth.signIn') }}</span>
    </button>

    <div v-else class="auth-user-wrap">
      <button
        class="avatar-trigger"
        :aria-expanded="menuOpen"
        :title="authStore.user?.displayName || authStore.user?.email || ''"
        @click.stop="menuOpen = !menuOpen"
        type="button"
      >
        <img
          v-if="authStore.user?.photoURL && !avatarError"
          :src="authStore.user.photoURL"
          :alt="authStore.user.displayName || 'User'"
          class="avatar-img"
          referrerpolicy="no-referrer"
          @error="avatarError = true"
        />
        <span v-else class="avatar-fallback">{{ initials }}</span>
        <span
          class="sync-dot"
          :class="authStore.syncStatus"
          :title="$t('auth.status.' + authStore.syncStatus)"
        ></span>
      </button>

      <Transition name="dropdown">
        <div v-if="menuOpen" class="account-dropdown" role="menu">
          <div class="account-head">
            <img
              v-if="authStore.user?.photoURL && !avatarError"
              :src="authStore.user.photoURL"
              :alt="authStore.user.displayName || 'User'"
              class="account-avatar-lg"
              referrerpolicy="no-referrer"
            />
            <span v-else class="account-avatar-lg fallback">{{ initials }}</span>
            <div class="account-meta">
              <strong class="account-name">{{ authStore.user?.displayName || 'Google' }}</strong>
              <span class="account-email">{{ authStore.user?.email }}</span>
            </div>
          </div>

          <div class="sync-badge-row" :class="authStore.syncStatus">
            <i
              :class="
                authStore.syncStatus === 'syncing'
                  ? 'pi pi-spin pi-sync'
                  : authStore.syncStatus === 'error'
                    ? 'pi pi-exclamation-triangle'
                    : 'pi pi-cloud'
              "
            ></i>
            <span>{{ $t('auth.status.' + authStore.syncStatus) }}</span>
          </div>

          <div class="account-actions">
            <button
              class="account-action-btn"
              :disabled="authStore.syncStatus === 'syncing'"
              @click="handleSyncNow"
              type="button"
            >
              <i class="pi pi-refresh"></i>
              <span>{{ $t('auth.syncNow') }}</span>
            </button>
            <button
              class="account-action-btn danger"
              :disabled="authStore.isLoading"
              @click="handleSignOut"
              type="button"
            >
              <i class="pi pi-sign-out"></i>
              <span>{{ $t('auth.signOut') }}</span>
            </button>
          </div>
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.auth-control {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.google-signin-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  height: 32px;
  padding: 0 0.7rem;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-h);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.16s ease;
  box-shadow: var(--shadow-xs);
  white-space: nowrap;
}

.google-signin-btn:hover:not(:disabled) {
  border-color: var(--primary);
  background: var(--primary-soft);
  color: var(--primary);
}

.google-signin-btn:disabled {
  opacity: 0.65;
  cursor: wait;
}

.google-g-icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}

.auth-user-wrap {
  position: relative;
}

.avatar-trigger {
  position: relative;
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 999px;
  border: 2px solid var(--border);
  background: var(--primary-soft);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: border-color 0.16s ease, transform 0.15s ease;
}

.avatar-trigger:hover {
  border-color: var(--primary);
  transform: scale(1.04);
}

.avatar-img {
  width: 100%;
  height: 100%;
  border-radius: 999px;
  object-fit: cover;
  display: block;
}

.avatar-fallback {
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--primary);
}

.sync-dot {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 10px;
  height: 10px;
  border-radius: 999px;
  border: 2px solid var(--bg-card);
  background: var(--muted);
}

.sync-dot.synced {
  background: #16a34a;
}

.sync-dot.syncing {
  background: #eab308;
}

.sync-dot.error {
  background: #dc2626;
}

.account-dropdown {
  position: absolute;
  top: calc(100% + 0.5rem);
  right: 0;
  width: 260px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  padding: 0.85rem;
  z-index: 250;
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
}

.account-head {
  display: flex;
  align-items: center;
  gap: 0.65rem;
}

.account-avatar-lg {
  width: 38px;
  height: 38px;
  border-radius: 999px;
  object-fit: cover;
  flex-shrink: 0;
}

.account-avatar-lg.fallback {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--primary-soft);
  color: var(--primary);
  font-weight: 700;
  font-size: 0.88rem;
}

.account-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.account-name {
  font-size: 0.88rem;
  color: var(--text-h);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.account-email {
  font-size: 0.76rem;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sync-badge-row {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.4rem 0.65rem;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--muted);
  font-size: 0.78rem;
  font-weight: 600;
}

.sync-badge-row.synced {
  background: var(--success-soft);
  color: var(--success);
}

.sync-badge-row.error {
  background: rgba(220, 38, 38, 0.12);
  color: #dc2626;
}

.account-actions {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  border-top: 1px solid var(--border);
  padding-top: 0.55rem;
}

.account-action-btn {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  width: 100%;
  padding: 0.5rem 0.65rem;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font-size: 0.84rem;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
  text-align: left;
}

.account-action-btn:hover:not(:disabled) {
  background: var(--bg-subtle);
  color: var(--text-h);
}

.account-action-btn.danger:hover:not(:disabled) {
  background: rgba(220, 38, 38, 0.1);
  color: #dc2626;
}

.dropdown-enter-active,
.dropdown-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.dropdown-enter-from,
.dropdown-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

@media (max-width: 640px) {
  .google-signin-btn {
    width: 32px;
    height: 32px;
    padding: 0;
    justify-content: center;
  }

  .avatar-trigger {
    width: 32px;
    height: 32px;
  }

  .google-btn-label {
    display: none;
  }

  .account-dropdown {
    width: min(260px, calc(100vw - 1.5rem));
  }
}
</style>
