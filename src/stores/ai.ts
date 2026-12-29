import { defineStore } from "pinia";
import { ref, computed } from "vue";
import { useProgressStore } from "./progress";
import { useLanguageStore } from "./language";
import { useAuthStore } from "./auth";
import { vocabulary } from "../data/vocabulary";
import { vocabularyRu } from "../data/vocabularyRu";
import { thematicDictionariesId, thematicDictionariesRu } from "../data/thematicVocabulary";

export const CLOUD_AI_ENDPOINT = "https://indonesian-textbook-ai.pulauberapi.workers.dev";

export interface AIChatVoice {
  id: string;
  labelRu: string;
  labelId: string;
}

export const AI_CHAT_VOICES: AIChatVoice[] = [
  { id: "Sulafat", labelRu: "Sulafat — тёплый (ж)", labelId: "Sulafat — hangat (P)" },
  { id: "Kore", labelRu: "Kore — чёткий (ж)", labelId: "Kore — jelas (P)" },
  { id: "Vindemiatrix", labelRu: "Vindemiatrix — мягкий (ж)", labelId: "Vindemiatrix — lembut (P)" },
  { id: "Aoede", labelRu: "Aoede — лёгкий (ж)", labelId: "Aoede — ringan (P)" },
  { id: "Puck", labelRu: "Puck — бодрый (м)", labelId: "Puck — ceria (L)" },
  { id: "Achird", labelRu: "Achird — дружелюбный (м)", labelId: "Achird — ramah (L)" },
  { id: "Charon", labelRu: "Charon — спокойный (м)", labelId: "Charon — tenang (L)" },
];

const VOICE_STORAGE_KEY = "ai_chat_voice_v1";
const AUTOSPEAK_STORAGE_KEY = "ai_chat_autospeak_v1";
const MAX_TTS_CACHE_ENTRIES = 60;

export interface ChatMessage {
  role: "user" | "model";
  content: string;
  rawContent?: string;
  recommendedWords?: string[];
  corrections?: {
    word: string;
    correctForm: string;
    explanation: string;
  }[];
  error?: boolean;
}

export type AIStatus =
  | "checking"
  | "ready"
  | "not_configured"
  | "unauthorized"
  | "error";

export const useAIStore = defineStore("ai", () => {
  const authStore = useAuthStore();

  // Only the signed-in owner sees AI Chat in navigation & can access it
  const isSupported = computed(() => authStore.isOwner);
  const status = ref<AIStatus>("checking");
  const activeModel = ref("gemini-3.5-flash-lite");
  const activeTtsModel = ref("gemini-3.8-flash-lite-tts");
  const selectedVoice = ref<string>(
    (typeof window !== "undefined" && localStorage.getItem(VOICE_STORAGE_KEY)) || "Sulafat",
  );
  const autoSpeak = ref<boolean>(
    typeof window !== "undefined" && localStorage.getItem(AUTOSPEAK_STORAGE_KEY) === "1",
  );
  const messages = ref<ChatMessage[]>([]);
  const isGenerating = ref(false);

  const ttsCache = new Map<string, string>();
  let lastCheckedUid: string | null = null;

  function setVoice(voiceId: string) {
    selectedVoice.value = voiceId;
    try {
      localStorage.setItem(VOICE_STORAGE_KEY, voiceId);
    } catch {
      // ignore storage errors
    }
  }

  function toggleAutoSpeak() {
    autoSpeak.value = !autoSpeak.value;
    try {
      localStorage.setItem(AUTOSPEAK_STORAGE_KEY, autoSpeak.value ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }

  async function synthesizeSpeech(
    text: string,
    targetLang: string,
    voiceOverride?: string,
  ): Promise<string | null> {
    const cleanText = text.trim().slice(0, 450);
    if (!cleanText || !authStore.isOwner) return null;

    const voice = voiceOverride || selectedVoice.value || (targetLang === "ru" ? "Kore" : "Sulafat");
    const cacheKey = `${targetLang}:${voice}:${cleanText}`;
    const cached = ttsCache.get(cacheKey);
    if (cached) return cached;

    try {
      let token = await authStore.getIdToken(false);
      if (!token) return null;

      const doFetch = (bearer: string) =>
        fetch(`${CLOUD_AI_ENDPOINT}/api/tts`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${bearer}`,
          },
          body: JSON.stringify({
            text: cleanText,
            targetLang,
            voice,
          }),
        });

      let resp = await doFetch(token);
      if (resp.status === 401) {
        token = await authStore.getIdToken(true);
        if (token) resp = await doFetch(token);
      }

      if (!resp.ok) {
        console.warn(`[AIChat] Cloud TTS failed with HTTP ${resp.status}`);
        return null;
      }

      const usedTtsModel = resp.headers.get("X-TTS-Model");
      if (usedTtsModel) activeTtsModel.value = usedTtsModel;

      const blob = await resp.blob();
      if (!blob || blob.size === 0) return null;

      const blobUrl = URL.createObjectURL(blob);
      if (ttsCache.size >= MAX_TTS_CACHE_ENTRIES) {
        const oldestKey = ttsCache.keys().next().value;
        if (oldestKey) {
          const oldestUrl = ttsCache.get(oldestKey);
          if (oldestUrl) URL.revokeObjectURL(oldestUrl);
          ttsCache.delete(oldestKey);
        }
      }
      ttsCache.set(cacheKey, blobUrl);
      return blobUrl;
    } catch (e) {
      console.warn("[AIChat] Cloud TTS request error:", e);
      return null;
    }
  }

  async function initialize(force = false): Promise<boolean> {
    if (!authStore.isReady) {
      status.value = "checking";
      return false;
    }

    if (!authStore.isOwner) {
      status.value = "unauthorized";
      lastCheckedUid = null;
      return false;
    }

    const uid = authStore.user?.uid || null;
    if (!force && lastCheckedUid === uid && (status.value === "ready" || status.value === "not_configured")) {
      return status.value === "ready";
    }

    status.value = "checking";
    try {
      let token = await authStore.getIdToken(false);
      if (!token) {
        status.value = "unauthorized";
        return false;
      }

      let resp = await fetch(`${CLOUD_AI_ENDPOINT}/api/status`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });

      if (resp.status === 401) {
        token = await authStore.getIdToken(true);
        if (token) {
          resp = await fetch(`${CLOUD_AI_ENDPOINT}/api/status`, {
            method: "GET",
            headers: { Authorization: `Bearer ${token}` },
          });
        }
      }

      if (resp.status === 401 || resp.status === 403) {
        status.value = "unauthorized";
        return false;
      }

      if (!resp.ok) {
        status.value = "error";
        return false;
      }

      const data = (await resp.json()) as {
        ok?: boolean;
        configured?: boolean;
        model?: string;
        ttsModel?: string;
      };

      lastCheckedUid = uid;
      if (data.model) activeModel.value = data.model;
      if (data.ttsModel) activeTtsModel.value = data.ttsModel;
      status.value = data.configured ? "ready" : "not_configured";
      return status.value === "ready";
    } catch (e) {
      console.error("[AIChat] Status check failed:", e);
      status.value = "error";
      return false;
    }
  }

  async function startNewSession() {
    if (status.value !== "ready") {
      await initialize(true);
    }
  }

  function buildAllowedVocabulary(targetLang: string): string[] {
    const progressStore = useProgressStore();
    const courseWords = targetLang === "ru" ? vocabularyRu : vocabulary;
    const thematic = targetLang === "ru" ? thematicDictionariesRu : thematicDictionariesId;
    const picked: string[] = [];
    const seen = new Set<string>();

    const addWord = (raw: string) => {
      const clean = raw.split(/[/,]/)[0].replace(/\([^)]*\)/g, "").trim();
      const key = clean.toLowerCase();
      if (!clean || seen.has(key) || picked.length >= 420) return;
      seen.add(key);
      picked.push(clean);
    };

    // 1. Learner's already-studied words first (i+1 personalization)
    for (const w of courseWords) {
      if (progressStore.getWordMemoryLevel(w.id) >= 1) {
        addWord(w.word);
      }
    }
    // 2. Conversational words/phrases from slang thematic dictionary
    const convTheme = thematic.find((t) => t.id === (targetLang === "ru" ? "slang_ru" : "slang"));
    if (convTheme) {
      for (const tw of convTheme.words) addWord(tw.word);
    }
    // 3. Core course words (early lessons first)
    for (const w of courseWords) {
      if (picked.length >= 420) break;
      addWord(w.word);
    }
    return picked;
  }

  async function sendMessage(text: string) {
    if (isGenerating.value || !authStore.isOwner) return;

    const langStore = useLanguageStore();
    isGenerating.value = true;

    messages.value.push({
      role: "user",
      content: text,
    });

    const historyPayload = messages.value
      .filter((m) => !m.error && m.content && m.content !== "...")
      .slice(-10)
      .map((m) => ({
        role: m.role,
        content: m.content.replace(/<[^>]*>/g, ""),
      }));

    const allowedWords = buildAllowedVocabulary(langStore.targetLang);

    try {
      let token = await authStore.getIdToken(false);
      if (!token) {
        status.value = "unauthorized";
        return;
      }

      const doFetch = (bearer: string) =>
        fetch(`${CLOUD_AI_ENDPOINT}/api/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${bearer}`,
          },
          body: JSON.stringify({
            targetLang: langStore.targetLang,
            messages: historyPayload,
            allowedWords,
          }),
        });

      let resp = await doFetch(token);
      if (resp.status === 401) {
        token = await authStore.getIdToken(true);
        if (token) resp = await doFetch(token);
      }

      if (resp.status === 401 || resp.status === 403) {
        status.value = "unauthorized";
        messages.value.push({
          role: "model",
          content:
            langStore.interfaceLang === "id"
              ? "Akses ditolak. Silakan masuk kembali dengan akun pemilik."
              : "Доступ запрещён. Пожалуйста, войдите снова в аккаунт владельца.",
          error: true,
        });
        return;
      }

      if (resp.status === 503) {
        const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
        if (errJson.error === "api_key_missing") {
          status.value = "not_configured";
          return;
        }
      }

      if (resp.status === 429) {
        messages.value.push({
          role: "model",
          content:
            langStore.interfaceLang === "id"
              ? "Batas permintaan sementara tercapai. Tunggu sebentar lalu coba lagi."
              : "Достигнут временный лимит запросов. Подождите немного и попробуйте снова.",
          error: true,
        });
        return;
      }

      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const parsed = (await resp.json()) as {
        reply?: string;
        recommendedWords?: string[];
        corrections?: { word: string; correctForm: string; explanation: string }[];
        model?: string;
      };

      if (parsed.model) activeModel.value = parsed.model;
      messages.value.push({
        role: "model",
        content: parsed.reply || "...",
        recommendedWords: parsed.recommendedWords || [],
        corrections: parsed.corrections || [],
      });

      const progressStore = useProgressStore();

      if (parsed.corrections && parsed.corrections.length > 0) {
        parsed.corrections.forEach((c) => {
          if (c.word) {
            const cleanedWord = c.word.replace(/[^\p{L}\p{N}\s]/gu, "").trim();
            progressStore.resetWordMastery(cleanedWord);
          }
        });
      }

      const previousMsg = messages.value[messages.value.length - 3];
      if (previousMsg && previousMsg.recommendedWords) {
        previousMsg.recommendedWords.forEach((word) => {
          const normalizedUserText = text.toLowerCase();
          const normalizedWord = word.toLowerCase().trim();

          if (normalizedUserText.includes(normalizedWord)) {
            const wasCorrected = parsed.corrections?.some(
              (c) => c.word && c.word.toLowerCase().trim() === normalizedWord,
            );
            if (!wasCorrected) {
              progressStore.incrementWordMastery(word);
            }
          }
        });
      }
    } catch (e) {
      console.error("[AIChat] Request error:", e);
      messages.value.push({
        role: "model",
        content:
          langStore.interfaceLang === "id"
            ? "Gagal menerima jawaban dari Gemini Cloud. Coba lagi."
            : "Не удалось получить ответ от облачного Gemini. Попробуйте ещё раз.",
        error: true,
      });
    } finally {
      isGenerating.value = false;
    }
  }

  async function resetChat() {
    messages.value = [];
    isGenerating.value = false;
  }

  return {
    isSupported,
    status,
    activeModel,
    activeTtsModel,
    selectedVoice,
    autoSpeak,
    messages,
    isGenerating,
    initialize,
    startNewSession,
    sendMessage,
    resetChat,
    setVoice,
    toggleAutoSpeak,
    synthesizeSpeech,
  };
});
