<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from "vue";
import { useRouter } from "vue-router";
import { useAIStore, AI_CHAT_VOICES } from "../stores/ai";
import { useAuthStore } from "../stores/auth";
import { useProgressStore } from "../stores/progress";
import { useLanguageStore } from "../stores/language";
import { useVocabulary } from "../composables/useVocabulary";
import { useSpeech } from "../composables/useSpeech";
import { useTinyASR } from "../composables/useTinyASR";
import CharacterAvatar from "../components/common/CharacterAvatar.vue";
import HintableText from "../components/lesson/HintableText.vue";
import { getCharacterName } from "../utils/characters";

const props = defineProps<{
  lessonMode?: boolean;
}>();

const aiStore = useAIStore();
const authStore = useAuthStore();
const progressStore = useProgressStore();
const langStore = useLanguageStore();
const { fullDictionary } = useVocabulary();
const { speak, stop: stopBrowserSpeech, isSpeaking } = useSpeech();
const asr = useTinyASR();

let inputPrefixBeforeVoice = "";

function getWordLevel(wordId: number): number {
  return progressStore.getWordMemoryLevel(wordId);
}

function plainMessageText(content: string): string {
  return content.replace(/<[^>]*>/g, "");
}

const activeSpokenIdx = ref<number | null>(null);
const activeSpokenSlow = ref(false);
const loadingSpokenIdx = ref<number | null>(null);
const isCloudPlaying = ref(false);

let activeAudio: HTMLAudioElement | null = null;
let playGeneration = 0;

function stopAllAudio() {
  playGeneration += 1;
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.src = "";
    activeAudio = null;
  }
  stopBrowserSpeech();
  isCloudPlaying.value = false;
  activeSpokenIdx.value = null;
  activeSpokenSlow.value = false;
  loadingSpokenIdx.value = null;
}

const mentorMascot = computed(() =>
  langStore.targetLang === "ru" ? "udod" : "cendrawasih",
);
const mentorMascotName = computed(() =>
  getCharacterName(mentorMascot.value, langStore.interfaceLang),
);
const mentorCharacter = computed(() =>
  langStore.targetLang === "ru" ? "anna" : "siti",
);
const mentorCharacterName = computed(() =>
  getCharacterName(mentorCharacter.value, langStore.targetLang),
);
const learnerCharacter = computed(() =>
  langStore.targetLang === "ru" ? "budi" : "ivan",
);
const userSelfLabel = computed(() =>
  langStore.interfaceLang === "id" ? "Saya" : "Я",
);

async function speakAIMessage(content: string, idx: number, slow = false) {
  if (
    (isCloudPlaying.value || isSpeaking.value || loadingSpokenIdx.value === idx) &&
    activeSpokenIdx.value === idx &&
    activeSpokenSlow.value === slow
  ) {
    stopAllAudio();
    return;
  }
  if (loadingSpokenIdx.value === idx && activeSpokenSlow.value === slow) {
    stopAllAudio();
    return;
  }

  stopAllAudio();
  const gen = ++playGeneration;

  // Strip HTML tags and speak only the target-language part before "/"
  const plainText = content.replace(/<[^>]*>/g, "");
  const targetPart = plainText.split(/\s*\/\s*/)[0].trim() || plainText;

  loadingSpokenIdx.value = idx;
  activeSpokenSlow.value = slow;

  const audioUrl = await aiStore.synthesizeSpeech(targetPart, langStore.targetLang);
  if (gen !== playGeneration) return;

  loadingSpokenIdx.value = null;

  if (audioUrl) {
    const audio = new Audio(audioUrl);
    audio.playbackRate = slow ? 0.78 : 1.0;
    activeAudio = audio;
    activeSpokenIdx.value = idx;
    isCloudPlaying.value = true;

    const cleanup = () => {
      if (activeAudio === audio) {
        activeAudio = null;
        isCloudPlaying.value = false;
        activeSpokenIdx.value = null;
        activeSpokenSlow.value = false;
      }
    };
    audio.addEventListener("ended", cleanup, { once: true });
    audio.addEventListener("error", cleanup, { once: true });

    try {
      await audio.play();
    } catch {
      cleanup();
    }
    return;
  }

  // Fallback to browser SpeechSynthesis if Cloud TTS is temporarily unavailable
  activeSpokenIdx.value = idx;
  speak(targetPart, { rate: slow ? 0.68 : undefined });
}

async function speakCorrection(text: string) {
  stopAllAudio();
  const gen = ++playGeneration;
  const audioUrl = await aiStore.synthesizeSpeech(text, langStore.targetLang);
  if (gen !== playGeneration) return;

  if (audioUrl) {
    const audio = new Audio(audioUrl);
    activeAudio = audio;
    isCloudPlaying.value = true;
    const cleanup = () => {
      if (activeAudio === audio) {
        activeAudio = null;
        isCloudPlaying.value = false;
      }
    };
    audio.addEventListener("ended", cleanup, { once: true });
    audio.addEventListener("error", cleanup, { once: true });
    try {
      await audio.play();
    } catch {
      cleanup();
    }
    return;
  }

  speak(text);
}

watch(isSpeaking, (speaking) => {
  if (!speaking && !isCloudPlaying.value && loadingSpokenIdx.value === null) {
    activeSpokenIdx.value = null;
    activeSpokenSlow.value = false;
  }
});

function onVoiceChange(event: Event) {
  const val = (event.target as HTMLSelectElement).value;
  if (val) aiStore.setVoice(val);
}

async function handleToggleMic() {
  if (asr.state.value === "recording") {
    await asr.stopRecording();
    return;
  }
  if (asr.state.value === "loading" || asr.state.value === "finalizing") {
    return;
  }

  stopAllAudio();
  inputPrefixBeforeVoice = messageInput.value.trim();
  const asrLang = langStore.targetLang === "ru" ? "ru" : "id";
  await asr.startRecording(asrLang, {
    onTranscript(spoken) {
      const clean = spoken.trim();
      messageInput.value = inputPrefixBeforeVoice
        ? clean
          ? `${inputPrefixBeforeVoice} ${clean}`
          : inputPrefixBeforeVoice
        : clean;
    },
  });
}

onBeforeUnmount(() => {
  asr.abortRecording();
  stopAllAudio();
});
const router = useRouter();

const messageInput = ref("");
const messagesContainer = ref<HTMLElement | null>(null);

const goalTurnCount = 6;

// Подсчет количества реплик пользователя для прогресса урока
const userTurnCount = computed(() => {
  return aiStore.messages.filter((m) => m.role === "user").length;
});

const isGoalMet = computed(() => {
  return userTurnCount.value >= goalTurnCount;
});

function pushInitialGreeting() {
  if (aiStore.messages.length > 0) return;
  if (langStore.targetLang === "ru") {
    aiStore.messages.push({
      role: "model",
      content: "Привет! Добро пожаловать. Меня зовут Анна. Как тебя зовут? / Halo! Selamat datang. Nama saya Anna. Siapa namamu?",
      recommendedWords: ["привет", "меня", "зовут", "я"],
      corrections: [],
    });
  } else {
    aiStore.messages.push({
      role: "model",
      content: "Halo! Selamat datang. Nama saya Siti. Siapa nama Anda? / Привет! Добро пожаловать. Меня зовут Сити. Как вас зовут?",
      recommendedWords: ["nama", "saya", "selamat", "datang"],
      corrections: [],
    });
  }
}

async function syncAccessAndInit(force = false) {
  const ready = await aiStore.initialize(force);
  if (ready) {
    pushInitialGreeting();
  }
}

async function handleSignIn() {
  const ok = await authStore.signInWithGoogle();
  if (ok) {
    await syncAccessAndInit(true);
  }
}

// Инициализация и реакция на вход/выход аккаунта
onMounted(() => {
  void syncAccessAndInit(false);
});

watch(
  () => [authStore.isReady, authStore.isOwner, authStore.user?.uid],
  () => {
    void syncAccessAndInit(true);
  },
);

watch(
  () => langStore.targetLang,
  async () => {
    asr.abortRecording();
    stopAllAudio();
    if (aiStore.status === "ready") {
      await aiStore.resetChat();
      pushInitialGreeting();
    }
  },
);

// Автоскролл чата при новых сообщениях и индикаторе печати
watch(
  () => [aiStore.messages.length, aiStore.isGenerating],
  () => {
    scrollToBottom();
  },
);

async function scrollToBottom() {
  await nextTick();
  if (messagesContainer.value) {
    messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight;
  }
}

// Отправка сообщения
async function handleSend() {
  if (asr.state.value === "recording") {
    await asr.stopRecording();
  }
  const text = messageInput.value.trim();
  if (!text || aiStore.isGenerating) return;

  messageInput.value = "";
  await aiStore.sendMessage(text);
  scrollToBottom();

  const lastIdx = aiStore.messages.length - 1;
  const lastMsg = aiStore.messages[lastIdx];
  if (aiStore.autoSpeak && lastMsg && lastMsg.role === "model" && !lastMsg.error) {
    void speakAIMessage(lastMsg.content, lastIdx, false);
  }
}

// Сброс чата
async function handleReset() {
  asr.abortRecording();
  stopAllAudio();
  await aiStore.resetChat();
  pushInitialGreeting();
}

// Получить перевод слова из словаря для всплывающей подсказки
function getWordTranslation(word: string): string {
  const clean = word.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").trim();
  const found = fullDictionary.value.find((v) =>
    v.word
      .split(/[/,]/)
      .some((part) => part.replace(/\([^)]*\)/g, "").trim().toLowerCase() === clean),
  );
  return found ? found.translation : "—";
}

// Вычислить прозрачность чипса на базе уровня mastery (0-5)
function getWordOpacity(word: string): number {
  const clean = word.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").trim();
  const mastery = progressStore.getWordMastery(clean);
  // Чем выше mastery, тем более прозрачное слово (минимум 0.15, чтобы было слегка заметно)
  return Math.max(0.15, 1 - mastery / 5);
}

// Клик по подсказке вставляет слово в поле ввода
function insertWord(word: string) {
  const clean = word.replace(/[^\p{L}\p{N}\s-]/gu, "").trim();
  if (messageInput.value) {
    messageInput.value += " " + clean;
  } else {
    messageInput.value = clean;
  }
}

// Завершить урок (доступно только в Lesson Mode)
function handleCompleteLesson() {
  if (props.lessonMode && isGoalMet.value) {
    progressStore.completeLesson(17, 100);
    // Перенаправление на страницу прогресса или главную
    router.push(`/${langStore.interfaceLang}/${langStore.targetLang}/progress`);
  }
}
</script>

<template>
  <div class="ai-chat-view" :class="{ 'lesson-mode': lessonMode }">
    <div class="chat-header" v-if="!lessonMode">
      <CharacterAvatar
        variant="full"
        :character="mentorMascot"
        :size="62"
        :label="mentorMascotName"
        class="chat-header-mascot"
      />
      <div class="chat-header-text">
        <h2><i class="pi pi-comments"></i> {{ $t('aiChat.title') }}</h2>
        <p class="subtitle">{{ $t('aiChat.subtitle') }} · {{ aiStore.activeModel }}</p>
      </div>
    </div>

    <!-- Проверка авторизации / статуса -->
    <div v-if="!authStore.isReady || aiStore.status === 'checking'" class="loading-container fade-in">
      <div class="loading-card">
        <i class="pi pi-spin pi-spinner spinner-icon"></i>
        <h3>{{ $t('aiChat.connecting') }}</h3>
      </div>
    </div>

    <!-- Доступ только для владельца -->
    <div v-else-if="!authStore.isOwner || aiStore.status === 'unauthorized'" class="unsupported-container fade-in">
      <div class="unsupported-card">
        <i class="pi pi-lock warning-icon"></i>
        <h3>{{ $t('aiChat.restrictedTitle') }}</h3>
        <p class="description">
          {{ authStore.isAuthenticated ? $t('aiChat.restrictedDescOther') : $t('aiChat.restrictedDescGuest') }}
        </p>

        <div class="card-actions">
          <PButton
            v-if="!authStore.isAuthenticated"
            :label="$t('auth.signInWithGoogle')"
            icon="pi pi-google"
            severity="primary"
            :loading="authStore.isLoading"
            @click="handleSignIn"
          />
          <PButton
            v-if="!lessonMode"
            :label="$t('aiChat.backHome')"
            icon="pi pi-arrow-left"
            severity="secondary"
            @click="router.push(`/${langStore.interfaceLang}/${langStore.targetLang}`)"
          />
        </div>
      </div>
    </div>

    <!-- Ключ GEMINI_API_KEY ещё не добавлен в Cloudflare Worker -->
    <div v-else-if="aiStore.status === 'not_configured'" class="unsupported-container fade-in">
      <div class="unsupported-card">
        <CharacterAvatar
          variant="full"
          :character="mentorMascot"
          :size="88"
          :label="mentorMascotName"
          class="mb-3"
        />
        <h3>{{ $t('aiChat.notConfiguredTitle') }}</h3>
        <p class="description">{{ $t('aiChat.notConfiguredDesc') }}</p>

        <div class="guide-box">
          <ul>
            <li v-html="$t('aiChat.notConfiguredStep1')"></li>
            <li v-html="$t('aiChat.notConfiguredStep2')"></li>
            <li v-html="$t('aiChat.notConfiguredStep3')"></li>
          </ul>
        </div>

        <div class="card-actions">
          <PButton
            :label="$t('aiChat.recheckBtn')"
            icon="pi pi-refresh"
            severity="primary"
            @click="syncAccessAndInit(true)"
          />
        </div>
      </div>
    </div>

    <!-- Ошибка соединения с воркером -->
    <div v-else-if="aiStore.status === 'error'" class="loading-container fade-in">
      <div class="loading-card">
        <i class="pi pi-exclamation-triangle warning-icon"></i>
        <h3>{{ $t('aiChat.connectionError') }}</h3>
        <div class="card-actions">
          <PButton
            :label="$t('aiChat.recheckBtn')"
            icon="pi pi-refresh"
            severity="primary"
            @click="syncAccessAndInit(true)"
          />
        </div>
      </div>
    </div>

    <!-- Готовый интерфейс чата -->
    <div v-else class="chat-main fade-in">
      <!-- Панель выбора голоса Gemini Cloud TTS -->
      <div class="chat-voice-bar">
        <label class="voice-picker">
          <span class="voice-label">
            <i class="pi pi-volume-up"></i>
            {{ $t('aiChat.voiceLabel') }}
          </span>
          <select
            class="voice-select"
            :value="aiStore.selectedVoice"
            @change="onVoiceChange"
          >
            <option
              v-for="voice in AI_CHAT_VOICES"
              :key="voice.id"
              :value="voice.id"
            >
              {{ langStore.interfaceLang === 'id' ? voice.labelId : voice.labelRu }}
            </option>
          </select>
        </label>

        <button
          type="button"
          class="autospeak-toggle"
          :class="{ active: aiStore.autoSpeak }"
          @click="aiStore.toggleAutoSpeak()"
        >
          <i :class="aiStore.autoSpeak ? 'pi pi-volume-up' : 'pi pi-volume-off'"></i>
          <span>{{ $t('aiChat.autoSpeak') }}</span>
        </button>
      </div>

      <!-- Цель урока в режиме урока -->
      <div v-if="lessonMode" class="lesson-goal-banner">
        <div class="goal-info">
          <span class="badge"><i class="pi pi-flag"></i></span>
          <div class="goal-text">
            <h5>{{ $t('aiChat.lessonGoal', { count: goalTurnCount }) }}</h5>
            <p>{{ $t('aiChat.lessonGoalProgress', { current: userTurnCount, target: goalTurnCount }) }}</p>
          </div>
        </div>
        <div class="goal-action">
          <PButton
            v-if="isGoalMet"
            :label="$t('aiChat.completeLesson')"
            icon="pi pi-check-circle"
            severity="success"
            @click="handleCompleteLesson"
            class="goal-btn animate-pulse"
          />
        </div>
      </div>

      <!-- Контейнер с сообщениями -->
      <div ref="messagesContainer" class="messages-scroll-area">
        <div
          v-for="(msg, idx) in aiStore.messages"
          :key="idx"
          class="message-wrapper"
          :class="msg.role"
        >
          <div class="chat-msg-row">
            <CharacterAvatar
              variant="full"
              :character="msg.role === 'user' ? learnerCharacter : mentorCharacter"
              :flip="msg.role === 'user'"
              :speaking="msg.role === 'model' && activeSpokenIdx === idx && (isCloudPlaying || isSpeaking)"
              :size="msg.role === 'user' ? 64 : 68"
              :label="msg.role === 'user' ? userSelfLabel : mentorCharacterName"
              class="chat-msg-char"
            />
            <div class="chat-msg-body">
              <div class="message-bubble" :class="{ 'error-bubble': msg.error }">
                <div class="bubble-header">
                  <span class="avatar-tag">
                    {{ msg.role === 'user' ? userSelfLabel : mentorCharacterName }}
                  </span>
                  <div v-if="msg.role === 'model' && !msg.error" class="bubble-audio-controls">
                    <button
                      type="button"
                      class="bubble-audio-btn"
                      :class="{
                        'is-active':
                          activeSpokenIdx === idx &&
                          !activeSpokenSlow &&
                          (isCloudPlaying || isSpeaking),
                      }"
                      @click.stop="speakAIMessage(msg.content, idx, false)"
                      :title="$t('aiChat.playNormal')"
                    >
                      <i
                        v-if="loadingSpokenIdx === idx && !activeSpokenSlow"
                        class="pi pi-spin pi-spinner"
                      ></i>
                      <span v-else>🔊</span>
                    </button>
                    <button
                      type="button"
                      class="bubble-audio-btn"
                      :class="{
                        'is-active':
                          activeSpokenIdx === idx &&
                          activeSpokenSlow &&
                          (isCloudPlaying || isSpeaking),
                      }"
                      @click.stop="speakAIMessage(msg.content, idx, true)"
                      :title="$t('aiChat.playSlow')"
                    >
                      <i
                        v-if="loadingSpokenIdx === idx && activeSpokenSlow"
                        class="pi pi-spin pi-spinner"
                      ></i>
                      <span v-else>🐢</span>
                    </button>
                  </div>
                </div>
                <div class="message-content">
                  <HintableText
                    v-if="!msg.error"
                    :text="plainMessageText(msg.content)"
                    :vocabulary="fullDictionary"
                    :target-lang="langStore.targetLang"
                    :get-memory-level="getWordLevel"
                    flow-zone="balanced"
                    mode="dialogue"
                  />
                  <template v-else>{{ msg.content }}</template>
                </div>
              </div>

              <!-- Исправление ошибок (показывается под сообщением ИИ, если ИИ нашел ошибку в предыдущем шаге пользователя) -->
              <div
                v-if="msg.role === 'model' && msg.corrections && msg.corrections.length > 0"
                class="corrections-wrapper fade-in"
              >
                <div class="corrections-header">
                  <i class="pi pi-info-circle"></i> {{ $t('aiChat.corrections') }}
                </div>
                <div
                  v-for="(corr, cidx) in msg.corrections"
                  :key="cidx"
                  class="correction-item"
                >
                  <span class="wrong-phrase">«{{ corr.word }}»</span>
                  <i class="pi pi-arrow-right"></i>
                  <span class="right-phrase">{{ corr.correctForm }}</span>
                  <button
                    class="audio-btn-inline"
                    @click.stop="speakCorrection(corr.correctForm)"
                    :title="$t('aiChat.playNormal')"
                  >
                    🔊
                  </button>
                  <p class="correction-explain">{{ corr.explanation }}</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Анимация печати -->
        <div v-if="aiStore.isGenerating" class="message-wrapper model typing">
          <div class="chat-msg-row">
            <CharacterAvatar
              variant="full"
              :character="mentorCharacter"
              mood="thinking"
              :size="68"
              :label="mentorCharacterName"
              class="chat-msg-char"
            />
            <div class="chat-msg-body">
              <div class="message-bubble">
                <span class="avatar-tag">{{ mentorCharacterName }}</span>
                <div class="typing-indicator">
                  <span></span>
                  <span></span>
                  <span></span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Панель инновационных подсказок с переменной прозрачностью -->
      <div class="hints-and-input-section">
        <!-- Пояснение как это работает (только в автономном режиме, чтобы не загромождать) -->
        <div v-if="!lessonMode && aiStore.messages.length <= 2" class="how-it-works-info fade-in">
          <i class="pi pi-question-circle"></i>
          <div>
            <strong>{{ $t('aiChat.howItWorksTitle') }}</strong>
            <p>{{ $t('aiChat.howItWorksDesc') }}</p>
          </div>
        </div>

        <!-- Список рекомендованных слов -->
        <div
          v-if="aiStore.messages[aiStore.messages.length - 1]?.recommendedWords?.length"
          class="recommended-words-panel"
        >
          <span class="panel-label">{{ $t('aiChat.recommendedWords') }}</span>
          <div class="chips-container">
            <div
              v-for="word in aiStore.messages[aiStore.messages.length - 1].recommendedWords"
              :key="word"
              class="word-chip"
              :style="{ opacity: getWordOpacity(word) }"
              v-tooltip.top="getWordTranslation(word)"
              @click="insertWord(word)"
            >
              <span class="chip-word">{{ word }}</span>
              <button
                class="chip-audio-btn"
                @click.stop="speak(word)"
                title="Прослушать"
              >🔊</button>
              <span class="chip-mastery-dot" :class="'level-' + progressStore.getWordMastery(word)"></span>
            </div>
          </div>
        </div>

        <!-- Статус локального распознавания речи TinyASR -->
        <div
          v-if="asr.state.value !== 'idle'"
          class="asr-status-bar fade-in"
          :class="{
            'is-recording': asr.state.value === 'recording',
            'is-error': asr.state.value === 'error',
          }"
        >
          <template v-if="asr.state.value === 'loading'">
            <div class="asr-status-row">
              <i class="pi pi-spin pi-spinner"></i>
              <span>
                {{
                  asr.downloadPct.value > 0 && asr.downloadPct.value < 100
                    ? $t('aiChat.asrDownloading', {
                        loaded: asr.downloadLoadedMb.value,
                        total: asr.downloadTotalMb.value,
                      })
                    : $t('aiChat.asrLoading')
                }}
              </span>
            </div>
            <div v-if="asr.downloadPct.value > 0 && asr.downloadPct.value < 100" class="asr-progress-track">
              <div class="asr-progress-fill" :style="{ width: asr.downloadPct.value + '%' }"></div>
            </div>
          </template>

          <template v-else-if="asr.state.value === 'recording'">
            <div class="asr-status-row asr-row-between">
              <span class="asr-status-left">
                <span class="asr-rec-dot" aria-hidden="true"></span>
                <span>{{ $t('aiChat.asrListening') }}</span>
              </span>
              <button type="button" class="asr-stop-pill" @click="handleToggleMic">
                {{ $t('aiChat.asrStop') }}
              </button>
            </div>
          </template>

          <template v-else-if="asr.state.value === 'finalizing'">
            <div class="asr-status-row">
              <i class="pi pi-spin pi-spinner"></i>
              <span>{{ $t('aiChat.asrFinalizing') }}</span>
            </div>
          </template>

          <template v-else-if="asr.state.value === 'error'">
            <div class="asr-status-row asr-row-between">
              <span class="asr-status-left">
                <i class="pi pi-exclamation-triangle"></i>
                <span>{{ $t('aiChat.asrError.' + (asr.errorCode.value || 'load_failed')) }}</span>
              </span>
              <button type="button" class="asr-close-btn" @click="asr.clearError()" aria-label="Close">
                ×
              </button>
            </div>
          </template>
        </div>

        <!-- Поле ввода -->
        <div class="input-bar">
          <PButton
            icon="pi pi-refresh"
            severity="secondary"
            text
            rounded
            v-tooltip.top="$t('aiChat.reset')"
            @click="handleReset"
            :disabled="aiStore.isGenerating"
          />
          <PInputText
            v-model="messageInput"
            :placeholder="$t('aiChat.inputPlaceholder')"
            class="chat-input"
            @keyup.enter="handleSend"
            :disabled="aiStore.isGenerating"
          />
          <PButton
            :icon="
              asr.state.value === 'recording'
                ? 'pi pi-stop-circle'
                : asr.state.value === 'loading' || asr.state.value === 'finalizing'
                  ? 'pi pi-spin pi-spinner'
                  : 'pi pi-microphone'
            "
            :severity="asr.state.value === 'recording' ? 'danger' : 'secondary'"
            :outlined="asr.state.value !== 'recording'"
            rounded
            :class="{ 'mic-recording-btn': asr.state.value === 'recording' }"
            :disabled="aiStore.isGenerating || asr.state.value === 'loading' || asr.state.value === 'finalizing'"
            v-tooltip.top="asr.state.value === 'recording' ? $t('aiChat.asrStop') : $t('aiChat.asrStartTooltip')"
            @click="handleToggleMic"
          />
          <PButton
            icon="pi pi-send"
            severity="primary"
            rounded
            @click="handleSend"
            :disabled="!messageInput.trim() || aiStore.isGenerating"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ai-chat-view {
  display: flex;
  flex-direction: column;
  height: calc(100vh - 120px);
  max-width: 900px;
  margin: 0 auto;
  padding: 1rem;
}

.lesson-mode {
  height: 600px;
  padding: 0;
}

.chat-header {
  display: flex;
  align-items: center;
  gap: 0.85rem;
  margin-bottom: 1rem;
}

.chat-header-mascot {
  flex-shrink: 0;
}

.chat-header-text {
  min-width: 0;
}

.chat-header h2 {
  font-size: 1.5rem;
  font-weight: 700;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
}

.subtitle {
  color: var(--p-text-muted-color);
  font-size: 0.9rem;
  margin: 0.25rem 0 0 0;
}

/* Состояния неподдерживаемости и загрузки */
.unsupported-container,
.loading-container {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
}

.unsupported-card,
.loading-card {
  background: var(--p-content-background);
  border: 1px solid var(--p-content-border-color);
  border-radius: var(--p-border-radius-xl);
  padding: 2rem;
  text-align: center;
  max-width: 550px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.05);
}

.card-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.65rem;
  margin-top: 1.25rem;
}

.warning-icon {
  font-size: 3rem;
  color: var(--p-orange-500);
  margin-bottom: 1rem;
}

.spinner-icon {
  font-size: 3rem;
  color: var(--p-primary-color);
  margin-bottom: 1rem;
}

.guide-box {
  background: var(--p-content-hover-background);
  border-radius: var(--p-border-radius-md);
  padding: 1.25rem;
  text-align: left;
  margin-top: 1.5rem;
}

.guide-box h4 {
  font-weight: 600;
  margin: 0 0 0.75rem 0;
}

.guide-box ul {
  padding-left: 1rem;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  font-size: 0.9rem;
}

.guide-box code {
  background: rgba(0, 0, 0, 0.08);
  padding: 0.1rem 0.3rem;
  border-radius: 3px;
  font-size: 0.85rem;
}

/* Главный интерфейс чата */
.chat-main {
  display: flex;
  flex-direction: column;
  flex: 1;
  background: var(--p-content-background);
  border: 1px solid var(--p-content-border-color);
  border-radius: var(--p-border-radius-xl);
  overflow: hidden;
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.03);
}

.lesson-goal-banner {
  background: linear-gradient(135deg, var(--p-primary-50) 0%, var(--p-primary-100) 100%);
  border-bottom: 1px solid var(--p-primary-200);
  padding: 0.75rem 1.25rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.app-dark .lesson-goal-banner {
  background: linear-gradient(135deg, rgba(var(--p-primary-950-rgb), 0.3) 0%, rgba(var(--p-primary-900-rgb), 0.5) 100%);
  border-bottom: 1px solid var(--p-primary-900);
}

.goal-info {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.goal-info .badge {
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
  width: 2.25rem;
  height: 2.25rem;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.1rem;
}

.goal-text h5 {
  font-size: 0.95rem;
  font-weight: 600;
  margin: 0;
}

.goal-text p {
  font-size: 0.8rem;
  color: var(--p-text-muted-color);
  margin: 0.15rem 0 0 0;
}

/* Сообщения */
.messages-scroll-area {
  flex: 1;
  overflow-y: auto;
  padding: 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.message-wrapper {
  display: flex;
  flex-direction: column;
  max-width: 82%;
}

.message-wrapper.user {
  align-self: flex-end;
}

.message-wrapper.model {
  align-self: flex-start;
}

.chat-msg-row {
  display: flex;
  align-items: flex-end;
  gap: 0.6rem;
}

.message-wrapper.user .chat-msg-row {
  flex-direction: row-reverse;
}

.chat-msg-char {
  flex-shrink: 0;
}

.chat-msg-body {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.message-bubble {
  border-radius: var(--p-border-radius-lg);
  padding: 0.75rem 1rem;
  font-size: 0.95rem;
  line-height: 1.4;
  position: relative;
}

.user .message-bubble {
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
  border-bottom-right-radius: 2px;
}

.user .message-bubble :deep(.hint-word) {
  border-bottom-color: rgba(255, 255, 255, 0.58);
}

.user .message-bubble :deep(.hint-word:hover),
.user .message-bubble :deep(.hint-word.active) {
  border-bottom-color: #ffffff;
  background-color: rgba(255, 255, 255, 0.16);
}

.model .message-bubble {
  background: var(--p-content-hover-background);
  color: var(--p-text-color);
  border-bottom-left-radius: 2px;
}

.error-bubble {
  background: var(--p-red-50) !important;
  color: var(--p-red-700) !important;
  border: 1px solid var(--p-red-200);
}

.app-dark .error-bubble {
  background: rgba(var(--p-red-950-rgb), 0.2) !important;
  color: var(--p-red-400) !important;
  border-color: rgba(var(--p-red-900-rgb), 0.4);
}

.bubble-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.25rem;
  gap: 0.5rem;
}

.bubble-audio-controls {
  display: inline-flex;
  align-items: center;
  gap: 0.15rem;
}

.bubble-audio-btn {
  background: none;
  border: 1px solid transparent;
  font-size: 0.85rem;
  cursor: pointer;
  padding: 0.12rem 0.28rem;
  border-radius: 6px;
  opacity: 0.6;
  transition: all 0.2s ease;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: inherit;
}

.bubble-audio-btn:hover {
  opacity: 1;
  transform: scale(1.12);
}

.bubble-audio-btn.is-active {
  opacity: 1;
  background: rgba(99, 102, 241, 0.16);
  border-color: var(--p-primary-color);
  box-shadow: 0 0 8px rgba(99, 102, 241, 0.35);
}

.chat-voice-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.5rem 1rem;
  border-bottom: 1px solid var(--p-content-border-color);
  background: var(--p-content-hover-background);
  flex-wrap: wrap;
}

.voice-picker {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}

.voice-label {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--p-text-muted-color);
  white-space: nowrap;
}

.voice-select {
  background: var(--p-content-background);
  color: var(--p-text-color);
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  padding: 0.28rem 0.6rem;
  font-size: 0.82rem;
  font-family: inherit;
  cursor: pointer;
  outline: none;
  transition: border-color 0.16s ease;
}

.voice-select:hover,
.voice-select:focus {
  border-color: var(--p-primary-color);
}

.autospeak-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.38rem;
  padding: 0.3rem 0.72rem;
  border-radius: 999px;
  border: 1px solid var(--p-content-border-color);
  background: var(--p-content-background);
  color: var(--p-text-muted-color);
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.16s ease;
  white-space: nowrap;
}

.autospeak-toggle:hover {
  border-color: var(--p-primary-color);
  color: var(--p-text-color);
}

.autospeak-toggle.active {
  background: rgba(99, 102, 241, 0.16);
  border-color: var(--p-primary-color);
  color: var(--p-primary-color);
}

.chip-audio-btn {
  background: none;
  border: none;
  font-size: 0.8rem;
  cursor: pointer;
  padding: 0 0.15rem;
  border-radius: 4px;
  opacity: 0.55;
  transition: all 0.2s ease;
  line-height: 1;
}

.chip-audio-btn:hover {
  opacity: 1;
  transform: scale(1.2);
}

.avatar-tag {
  font-size: 0.76rem;
  font-weight: 700;
  color: var(--p-text-muted-color);
  display: block;
}

.user .avatar-tag {
  color: rgba(255, 255, 255, 0.7);
  text-align: right;
}

/* Исправление ошибок */
.corrections-wrapper {
  margin-top: 0.5rem;
  background: rgba(var(--p-red-500-rgb), 0.05);
  border-left: 3px solid var(--p-red-500);
  padding: 0.5rem 0.75rem;
  border-radius: var(--p-border-radius-sm);
  font-size: 0.85rem;
}

.corrections-header {
  color: var(--p-red-600);
  font-weight: 600;
  margin-bottom: 0.25rem;
}

.correction-item {
  margin-top: 0.25rem;
}

.wrong-phrase {
  text-decoration: line-through;
  color: var(--p-red-500);
  font-weight: 500;
}

.right-phrase {
  color: var(--p-green-600);
  font-weight: 600;
  margin-left: 0.25rem;
}

.correction-explain {
  margin: 0.1rem 0 0 0;
  color: var(--p-text-muted-color);
}

/* Анимация набора текста */
.typing-indicator {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.25rem 0;
}

.typing-indicator span {
  width: 6px;
  height: 6px;
  background: var(--p-text-muted-color);
  border-radius: 50%;
  animation: bounce 1.4s infinite ease-in-out both;
}

.typing-indicator span:nth-child(1) { animation-delay: -0.32s; }
.typing-indicator span:nth-child(2) { animation-delay: -0.16s; }

@keyframes bounce {
  0%, 80%, 100% { transform: scale(0); }
  40% { transform: scale(1.0); }
}

/* Секция ввода и подсказок */
.hints-and-input-section {
  border-top: 1px solid var(--p-content-border-color);
  background: var(--p-content-background);
  padding: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.how-it-works-info {
  display: flex;
  gap: 0.5rem;
  align-items: flex-start;
  background: var(--p-content-hover-background);
  padding: 0.5rem 0.75rem;
  border-radius: var(--p-border-radius-md);
  font-size: 0.8rem;
  color: var(--p-text-muted-color);
}

.how-it-works-info i {
  color: var(--p-primary-color);
  font-size: 1rem;
  margin-top: 0.1rem;
}

.how-it-works-info p {
  margin: 0.15rem 0 0 0;
}

.recommended-words-panel {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.panel-label {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--p-text-muted-color);
}

.chips-container {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.word-chip {
  background: var(--p-content-hover-background);
  border: 1px solid var(--p-content-border-color);
  border-radius: 20px;
  padding: 0.35rem 0.75rem;
  font-size: 0.85rem;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  transition: all 0.2s ease;
  user-select: none;
}

.word-chip:hover {
  background: var(--p-primary-50);
  border-color: var(--p-primary-300);
  transform: translateY(-1px);
}

.app-dark .word-chip:hover {
  background: rgba(var(--p-primary-500-rgb), 0.15);
  border-color: var(--p-primary-700);
}

.chip-word {
  font-weight: 500;
}

.chip-mastery-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--p-content-border-color);
}

/* Цвета точек освоения */
.chip-mastery-dot.level-0 { background: var(--p-red-500); }
.chip-mastery-dot.level-1 { background: var(--p-orange-400); }
.chip-mastery-dot.level-2 { background: var(--p-yellow-400); }
.chip-mastery-dot.level-3 { background: var(--p-green-400); }
.chip-mastery-dot.level-4 { background: var(--p-green-500); }
.chip-mastery-dot.level-5 { background: var(--p-primary-color); }

.input-bar {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}

.asr-status-bar {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 0.45rem 0.75rem;
  border-radius: var(--p-border-radius-md);
  background: var(--p-content-hover-background);
  border: 1px solid var(--p-content-border-color);
  font-size: 0.8rem;
  color: var(--p-text-color);
}

.asr-status-bar.is-recording {
  border-color: rgba(239, 68, 68, 0.5);
  background: rgba(239, 68, 68, 0.08);
}

.asr-status-bar.is-error {
  border-color: rgba(239, 68, 68, 0.45);
  background: rgba(239, 68, 68, 0.08);
  color: var(--p-red-500);
}

.asr-status-row {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.asr-row-between {
  justify-content: space-between;
}

.asr-status-left {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
}

.asr-rec-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #ef4444;
  flex-shrink: 0;
  animation: asrDotPulse 1.1s ease-in-out infinite;
}

.asr-stop-pill {
  border: 1px solid rgba(239, 68, 68, 0.5);
  background: transparent;
  color: var(--p-red-500);
  border-radius: 999px;
  padding: 0.16rem 0.62rem;
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.asr-stop-pill:hover {
  background: rgba(239, 68, 68, 0.14);
}

.asr-close-btn {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 1.05rem;
  line-height: 1;
  cursor: pointer;
  padding: 0 0.25rem;
}

.asr-progress-track {
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: var(--p-content-border-color);
  overflow: hidden;
}

.asr-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--p-primary-color);
  transition: width 0.2s ease;
}

.mic-recording-btn {
  animation: micRingGlow 1.3s ease-in-out infinite;
}

@keyframes asrDotPulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.85); }
}

@keyframes micRingGlow {
  0%, 100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.45); }
  50% { box-shadow: 0 0 0 6px rgba(239, 68, 68, 0.14); }
}

@media (prefers-reduced-motion: reduce) {
  .asr-rec-dot,
  .mic-recording-btn {
    animation: none;
  }
}

.chat-input {
  flex: 1;
  border-radius: 24px;
}

.animate-pulse {
  animation: pulse 2s infinite;
}

@keyframes pulse {
  0% { transform: scale(1); }
  50% { transform: scale(1.03); box-shadow: 0 0 10px rgba(var(--p-success-500-rgb), 0.5); }
  100% { transform: scale(1); }
}

@media (max-width: 600px) {
  .message-wrapper {
    max-width: 94%;
  }

  .chat-msg-char {
    height: 54px !important;
  }

  .chat-header-mascot {
    height: 50px !important;
  }
}
</style>
