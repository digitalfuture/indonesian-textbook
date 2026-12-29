import { defineStore } from "pinia";
import { ref } from "vue";
import { useProgressStore } from "./progress";
import { useLanguageStore } from "./language";

interface ModernLanguageModelAPI {
  availability: () => Promise<"unavailable" | "downloadable" | "downloading" | "available">;
  create: (options: {
    initialPrompts?: Array<{ role: "system" | "user" | "assistant"; content: string }>;
    monitor?: (monitor: EventTarget) => void;
  }) => Promise<any>;
}

interface LegacyLanguageModelAPI {
  capabilities: () => Promise<{ available: "no" | "readily" | "after-download" }>;
  create: (options: { systemPrompt: string; monitor?: (monitor: EventTarget) => void }) => Promise<any>;
}

// Декларация типов для современного LanguageModel API и устаревшего window.ai в Google Chrome
declare global {
  interface Window {
    LanguageModel?: ModernLanguageModelAPI;
    ai?: {
      languageModel?: LegacyLanguageModelAPI;
      assistant?: LegacyLanguageModelAPI;
    };
  }
}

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

export const useAIStore = defineStore("ai", () => {
  const isSupported = ref(false);
  const status = ref<"checking" | "ready" | "downloadable" | "downloading" | "unsupported">("checking");
  const downloadProgress = ref(0);
  const messages = ref<ChatMessage[]>([]);
  const isGenerating = ref(false);

  let session: any = null;
  let apiFlavor: "modern" | "legacy" | null = null;
  let initPromise: Promise<boolean> | null = null;

  function getModernAPI(): ModernLanguageModelAPI | null {
    if (typeof window === "undefined") return null;
    const lm = (window as Window).LanguageModel;
    if (lm && typeof lm.availability === "function" && typeof lm.create === "function") {
      return lm;
    }
    return null;
  }

  function getLegacyAPI(): LegacyLanguageModelAPI | null {
    if (typeof window === "undefined" || !window.ai) return null;
    return window.ai.languageModel || window.ai.assistant || null;
  }

  // Инициализация и проверка поддержки Prompt API (modern LanguageModel + legacy window.ai)
  async function initialize(force = false) {
    if (initPromise && !force) return initPromise;

    initPromise = (async () => {
      status.value = "checking";

      try {
        const modern = getModernAPI();
        if (modern) {
          const availability = await modern.availability();
          if (availability === "unavailable") {
            isSupported.value = false;
            status.value = "unsupported";
            apiFlavor = null;
            return false;
          }

          apiFlavor = "modern";
          isSupported.value = true;
          if (availability === "available") {
            status.value = "ready";
          } else if (availability === "downloading") {
            status.value = "downloading";
          } else {
            status.value = "downloadable";
          }
          return true;
        }

        const legacy = getLegacyAPI();
        if (legacy) {
          const capabilities = await legacy.capabilities();
          if (capabilities.available === "no") {
            isSupported.value = false;
            status.value = "unsupported";
            apiFlavor = null;
            return false;
          }

          apiFlavor = "legacy";
          isSupported.value = true;
          status.value = capabilities.available === "after-download" ? "downloadable" : "ready";
          return true;
        }

        isSupported.value = false;
        status.value = "unsupported";
        apiFlavor = null;
        return false;
      } catch (e) {
        console.error("Error checking built-in AI capabilities:", e);
        isSupported.value = false;
        status.value = "unsupported";
        apiFlavor = null;
        return false;
      }
    })();

    return initPromise;
  }

  function buildSystemPrompt(): string {
    const langStore = useLanguageStore();
    const isLearningRu = langStore.targetLang === "ru";

    if (isLearningRu) {
      return `You are a friendly Russian language tutor practicing conversation with an Indonesian beginner student.
Respond ONLY with a valid raw JSON object (no markdown code fences).

JSON Structure:
{
  "reply": "your short conversational reply in simple Russian.",
  "recommendedWords": ["слово1", "слово2", "слово3"],
  "corrections": [
    {
      "word": "incorrect_word_or_phrase",
      "correctForm": "correct_form",
      "explanation": "short explanation in Indonesian why it was incorrect and how to fix it"
    }
  ]
}

Instructions:
1. Keep the "reply" short, friendly, and easy to understand for an A1 beginner.
2. Ask one simple question in your reply to keep the dialogue going.
3. If the user makes an error, list it in "corrections" with explanation in Indonesian. Otherwise return [].
4. "recommendedWords" must be 3-4 simple Russian words relevant to answering your question.
5. Speak Russian in "reply". Do not use English.`;
    }

    return `You are a helpful Indonesian language tutor. You are practicing conversation with a beginner student.
Respond ONLY with a JSON object. Do not include markdown code block formatting (like \`\`\`json), just raw JSON.

JSON Structure:
{
  "reply": "your conversational reply in Indonesian. Keep it simple and friendly.",
  "recommendedWords": ["word1", "word2", "word3"],
  "corrections": [
    {
      "word": "incorrect_word_or_phrase",
      "correctForm": "correct_form",
      "explanation": "short explanation in Russian why it was incorrect and how to fix it"
    }
  ]
}

Instructions:
1. Keep the "reply" short, friendly, and easy to understand (using basic Indonesian vocabulary from lessons 1-16).
2. Ask one simple question in your reply to keep the dialogue going.
3. If the user makes an error in vocabulary, grammar, or word order, list it in "corrections". If their sentence is correct, leave "corrections" as an empty array.
4. "recommendedWords" must be simple Indonesian words (e.g. saya, kamu, nama, dari, tinggal, makan, minum, pagi, kabar, baik, etc.) that will help the user formulate their next response.
5. Speak primarily Indonesian. Do not use English. Make sure explanations in corrections are in Russian.`;
  }

  function createDownloadMonitor() {
    return (m: EventTarget) => {
      m.addEventListener("downloadprogress", (ev: Event) => {
        const e = ev as ProgressEvent;
        status.value = "downloading";
        if (typeof e.total === "number" && e.total > 0) {
          downloadProgress.value = Math.min(100, Math.round((e.loaded / e.total) * 100));
        } else if (typeof e.loaded === "number" && e.loaded >= 0 && e.loaded <= 1) {
          downloadProgress.value = Math.min(100, Math.round(e.loaded * 100));
        }
      });
    };
  }

  // Создание новой сессии с системным промптом
  async function startNewSession() {
    if (session) {
      try {
        await session.destroy();
      } catch {
        // Игнорируем ошибки при очистке
      }
      session = null;
    }

    const systemPrompt = buildSystemPrompt();

    try {
      const modern = apiFlavor === "modern" ? getModernAPI() : getModernAPI();
      if (modern) {
        apiFlavor = "modern";
        session = await modern.create({
          initialPrompts: [{ role: "system", content: systemPrompt }],
          monitor: createDownloadMonitor(),
        });
        downloadProgress.value = 100;
        status.value = "ready";
        return;
      }

      const legacy = getLegacyAPI();
      if (legacy) {
        apiFlavor = "legacy";
        session = await legacy.create({
          systemPrompt,
          monitor: createDownloadMonitor(),
        });
        downloadProgress.value = 100;
        status.value = "ready";
        return;
      }

      throw new Error("Prompt API is not supported in this browser");
    } catch (e) {
      console.error("Error creating AI session:", e);
      // Если модель требует клика пользователя для скачивания (userActivation), оставляем downloadable
      const msg = e instanceof Error ? e.message : String(e);
      if (/activation|gesture/i.test(msg)) {
        status.value = "downloadable";
      } else {
        status.value = "unsupported";
      }
      throw e;
    }
  }

  // Отправка сообщения и стриминг ответа
  async function sendMessage(text: string) {
    if (isGenerating.value) return;

    if (!session) {
      await startNewSession();
    }

    isGenerating.value = true;
    
    // Добавляем сообщение пользователя
    messages.value.push({
      role: "user",
      content: text,
    });

    // Вставляем временное сообщение ИИ для стриминга
    const modelMsgIndex = messages.value.push({
      role: "model",
      content: "...",
      rawContent: "",
    }) - 1;

    try {
      const promptText = `User message: "${text}"\nRespond in JSON format as specified in the system prompt.`;
      let rawResponse = "";

      if (session.promptStreaming) {
        const stream = session.promptStreaming(promptText);
        for await (const chunk of stream) {
          // Modern LanguageModel yields incremental delta chunks; legacy window.ai yielded cumulative text
          if (apiFlavor === "legacy" && chunk.startsWith(rawResponse)) {
            rawResponse = chunk;
          } else {
            rawResponse += chunk;
          }
          messages.value[modelMsgIndex].rawContent = rawResponse;
        }
      } else {
        rawResponse = await session.prompt(promptText);
        messages.value[modelMsgIndex].rawContent = rawResponse;
      }

      // Парсим JSON
      const parsed = cleanAndParseJSON(rawResponse);
      messages.value[modelMsgIndex].content = parsed.reply;
      messages.value[modelMsgIndex].recommendedWords = parsed.recommendedWords || [];
      messages.value[modelMsgIndex].corrections = parsed.corrections || [];

      // Интеграция с progressStore для подсчета освоения слов
      const progressStore = useProgressStore();

      // Сбрасываем уровень освоения слов при ошибках
      if (parsed.corrections && parsed.corrections.length > 0) {
        parsed.corrections.forEach((c: any) => {
          if (c.word) {
            // Очищаем слово от пунктуации и пробелов
            const cleanedWord = c.word.replace(/[^\p{L}\p{N}\s]/gu, "").trim();
            progressStore.resetWordMastery(cleanedWord);
          }
        });
      }

      // Проверяем, использовал ли пользователь слова из предыдущей рекомендации ИИ
      const previousMsg = messages.value[messages.value.length - 3]; // user = -2, model = -1 (current), model previous = -3
      if (previousMsg && previousMsg.recommendedWords) {
        previousMsg.recommendedWords.forEach((word: string) => {
          const normalizedUserText = text.toLowerCase();
          const normalizedWord = word.toLowerCase().trim();

          if (normalizedUserText.includes(normalizedWord)) {
            // Проверяем, не было ли это слово помечено как ошибочное в текущем ответе
            const wasCorrected = parsed.corrections?.some(
              (c: any) => c.word && c.word.toLowerCase().trim() === normalizedWord
            );
            if (!wasCorrected) {
              progressStore.incrementWordMastery(word);
            }
          }
        });
      }

    } catch (e) {
      console.error("AI prompt error:", e);
      messages.value[modelMsgIndex].content = "Ошибка при получении ответа от встроенного ИИ Chrome.";
      messages.value[modelMsgIndex].error = true;
    } finally {
      isGenerating.value = false;
    }
  }

  // Сброс диалога
  async function resetChat() {
    messages.value = [];
    isGenerating.value = false;
    await startNewSession();
  }

  // Парсинг JSON-ответа
  function cleanAndParseJSON(text: string): { reply: string; recommendedWords: string[]; corrections: any[] } {
    let cleaned = text.trim();
    
    // Удаляем markdown разметку
    if (cleaned.startsWith("```")) {
      cleaned = cleaned.replace(/^```(?:json)?/, "").replace(/```$/, "").trim();
    }

    try {
      return JSON.parse(cleaned);
    } catch (e) {
      // Пытаемся извлечь JSON регулярным выражением
      const match = cleaned.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          return JSON.parse(match[0]);
        } catch (inner) {
          // Игнорируем
        }
      }
      
      // Возвращаем дефолтную структуру при ошибке
      return {
        reply: text,
        recommendedWords: [],
        corrections: [],
      };
    }
  }

  return {
    isSupported,
    status,
    downloadProgress,
    messages,
    isGenerating,
    initialize,
    startNewSession,
    sendMessage,
    resetChat,
  };
});
