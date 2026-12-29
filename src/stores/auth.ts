import { defineStore } from "pinia";
import { ref, computed, watch } from "vue";
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import { doc, getDoc, setDoc } from "firebase/firestore/lite";
import { auth, db, googleProvider } from "../lib/firebase";
import { useProgressStore } from "./progress";
import { mergeUserProgress, sanitizeForFirestore } from "../utils/mergeProgress";
import type { UserProgress } from "../utils/types";

export const OWNER_EMAIL = "pulauberapi@gmail.com";

export interface AuthUserProfile {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}

export type SyncStatus = "idle" | "syncing" | "synced" | "error";

export const useAuthStore = defineStore("auth", () => {
  const user = ref<AuthUserProfile | null>(null);
  const isReady = ref(false);
  const isLoading = ref(false);
  const syncStatus = ref<SyncStatus>("idle");
  const lastSyncedAt = ref<string | null>(null);
  const errorMessage = ref<string | null>(null);

  const isAuthenticated = computed(() => Boolean(user.value));
  const isOwner = computed(
    () => Boolean(user.value?.email && user.value.email.toLowerCase() === OWNER_EMAIL),
  );

  let initialized = false;
  let suppressAutoSync = false;
  let syncTimer: ReturnType<typeof setTimeout> | null = null;
  let hasPendingPush = false;

  function toProfile(fbUser: User): AuthUserProfile {
    return {
      uid: fbUser.uid,
      displayName: fbUser.displayName,
      email: fbUser.email,
      photoURL: fbUser.photoURL,
    };
  }

  async function pushToCloud(): Promise<boolean> {
    if (!user.value) return false;
    const progressStore = useProgressStore();
    hasPendingPush = false;
    syncStatus.value = "syncing";
    errorMessage.value = null;

    try {
      const refDoc = doc(db, "users", user.value.uid);
      const now = new Date().toISOString();
      const payload = sanitizeForFirestore({
        progress: progressStore.progress,
        updatedAt: now,
        profile: {
          displayName: user.value.displayName,
          email: user.value.email,
        },
      });
      await setDoc(refDoc, payload, { merge: true });
      lastSyncedAt.value = now;
      syncStatus.value = "synced";
      return true;
    } catch (err) {
      console.error("[AuthSync] Failed to push progress to Firestore:", err);
      syncStatus.value = "error";
      errorMessage.value = "sync_error";
      return false;
    }
  }

  async function syncWithCloud(mergeLocal = true): Promise<boolean> {
    if (!user.value) return false;
    const progressStore = useProgressStore();
    syncStatus.value = "syncing";
    errorMessage.value = null;

    try {
      const refDoc = doc(db, "users", user.value.uid);
      const snap = await getDoc(refDoc);
      const remoteData = snap.exists()
        ? (snap.data()?.progress as UserProgress | undefined)
        : undefined;

      if (remoteData && remoteData.lessons && remoteData.vocabulary && remoteData.statistics) {
        const nextProgress = mergeLocal
          ? mergeUserProgress(progressStore.progress, remoteData)
          : remoteData;

        suppressAutoSync = true;
        try {
          progressStore.replaceProgress(nextProgress);
        } finally {
          suppressAutoSync = false;
        }
      }

      return await pushToCloud();
    } catch (err) {
      console.error("[AuthSync] Cloud sync failed:", err);
      syncStatus.value = "error";
      errorMessage.value = "sync_error";
      return false;
    }
  }

  function schedulePush() {
    if (!user.value || suppressAutoSync) return;
    hasPendingPush = true;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      void pushToCloud();
    }, 1500);
  }

  function flushPendingPush() {
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
    if (hasPendingPush && user.value) {
      void pushToCloud();
    }
  }

  function init() {
    if (initialized) return;
    initialized = true;

    const progressStore = useProgressStore();

    // Handle redirect result if mobile browser fell back to redirect sign-in
    getRedirectResult(auth).catch((err) => {
      console.warn("[Auth] Redirect sign-in warning:", err);
    });

    onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        user.value = toProfile(fbUser);
        isReady.value = true;
        await syncWithCloud(true);
      } else {
        user.value = null;
        syncStatus.value = "idle";
        lastSyncedAt.value = null;
        isReady.value = true;
      }
    });

    // Auto-sync whenever meaningful progress changes locally
    watch(
      () => progressStore.lastLocalMutationAt,
      () => {
        schedulePush();
      },
    );

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") {
          flushPendingPush();
        }
      });
    }
  }

  async function signInWithGoogle(): Promise<boolean> {
    isLoading.value = true;
    errorMessage.value = null;
    try {
      await signInWithPopup(auth, googleProvider);
      return true;
    } catch (err: any) {
      const code = err?.code as string | undefined;
      if (
        code === "auth/popup-blocked" ||
        code === "auth/operation-not-supported-in-this-environment"
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return true;
        } catch (redirectErr) {
          console.error("[Auth] Redirect fallback failed:", redirectErr);
          errorMessage.value = "signin_failed";
          return false;
        }
      }
      if (
        code === "auth/popup-closed-by-user" ||
        code === "auth/cancelled-popup-request"
      ) {
        return false;
      }
      console.error("[Auth] Google sign-in error:", err);
      errorMessage.value = "signin_failed";
      return false;
    } finally {
      isLoading.value = false;
    }
  }

  async function signOut(): Promise<void> {
    isLoading.value = true;
    try {
      if (hasPendingPush && user.value) {
        if (syncTimer) {
          clearTimeout(syncTimer);
          syncTimer = null;
        }
        await pushToCloud();
      }
      await firebaseSignOut(auth);
      user.value = null;
      syncStatus.value = "idle";
      lastSyncedAt.value = null;
      errorMessage.value = null;
    } catch (err) {
      console.error("[Auth] Sign out failed:", err);
    } finally {
      isLoading.value = false;
    }
  }

  async function syncNow(): Promise<boolean> {
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
    return await syncWithCloud(true);
  }

  async function getIdToken(forceRefresh = false): Promise<string | null> {
    if (!auth.currentUser) return null;
    try {
      return await auth.currentUser.getIdToken(forceRefresh);
    } catch (err) {
      console.error("[Auth] Failed to get ID token:", err);
      return null;
    }
  }

  return {
    user,
    isReady,
    isLoading,
    isAuthenticated,
    isOwner,
    syncStatus,
    lastSyncedAt,
    errorMessage,
    init,
    signInWithGoogle,
    signOut,
    syncNow,
    getIdToken,
  };
});
