<script setup lang="ts">
import { computed, ref, watch, nextTick } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useLesson, type LessonStep } from "../composables/useLesson";
import { useLanguageStore } from "../stores/language";
import { useProgressStore } from "../stores/progress";
import { useSpeech } from "../composables/useSpeech";
import { useTranscription } from "../composables/useTranscription";
import { useExerciseData } from "../composables/useExercises";
import { useVocabulary } from "../composables/useVocabulary";
import LessonHeader from "../components/lesson/LessonHeader.vue";
import FlowSessionPlayer, {
  type CheatSheetContext,
} from "../components/lesson/FlowSessionPlayer.vue";
import type { DictionaryWord } from "../utils/types";
import { cleanFlowTranslation, highlightFocusWordsInSentence } from "../utils/flowText";
import AIChatView from "./AIChatView.vue";

const route = useRoute();
const router = useRouter();
const langStore = useLanguageStore();
const progressStore = useProgressStore();
const { speak } = useSpeech();
const { transcribe } = useTranscription();
const { allExercises } = useExerciseData();
const { vocabulary } = useVocabulary();

const lessonId = computed(() => parseInt(route.params.id as string));
const {
  lesson,
  isCompleted,
  currentStep,
  nextLesson,
  prevLesson,
} = useLesson(lessonId);

const lessonExercises = computed(() => {
  return allExercises.value
    .filter((e) => e.lessonId === lessonId.value)
    .sort((a, b) => a.id - b.id);
});

const lessonWords = computed(() => {
  const ids = lesson.value?.vocabulary || [];
  if (ids.length === 0) return [];
  const byId = new Map(vocabulary.value.map((w) => [w.id, w]));
  return ids.map((id) => byId.get(id)).filter((w): w is NonNullable<typeof w> => Boolean(w));
});

const lessonWordIds = computed(() => lesson.value?.vocabulary || []);
const lessonMemorySummary = computed(() =>
  lessonWordIds.value.length > 0
    ? progressStore.getMemorySummary(lessonWordIds.value)
    : null,
);
const previewExamples = computed(() => (lesson.value?.content.examples || []).slice(0, 3));
const showCheatSheet = ref(false);
const showFullTheory = ref(false);
const cheatSheetTab = ref<"words" | "rules">("words");
const cheatSheetSearch = ref("");
const cheatSheetSort = ref<"flow" | "alpha">("flow");
const cheatSheetContext = ref<CheatSheetContext>({
  currentWordIds: [],
  sessionWordIds: [],
  isExerciseStep: false,
});

const vocabById = computed(() => new Map(vocabulary.value.map((w) => [w.id, w])));

const currentStepWords = computed<DictionaryWord[]>(() =>
  cheatSheetContext.value.currentWordIds
    .map((id) => vocabById.value.get(id))
    .filter((w): w is DictionaryWord => Boolean(w)),
);

const sessionWordsFiltered = computed<DictionaryWord[]>(() => {
  const currentSet = new Set(cheatSheetContext.value.currentWordIds);
  return cheatSheetContext.value.sessionWordIds
    .filter((id) => !currentSet.has(id))
    .map((id) => vocabById.value.get(id))
    .filter((w): w is DictionaryWord => Boolean(w));
});

const otherLessonWords = computed<DictionaryWord[]>(() => {
  const seen = new Set([
    ...cheatSheetContext.value.currentWordIds,
    ...cheatSheetContext.value.sessionWordIds,
  ]);
  return lessonWords.value.filter((w) => !seen.has(w.id));
});

const allCheatSheetWords = computed<DictionaryWord[]>(() => [
  ...currentStepWords.value,
  ...sessionWordsFiltered.value,
  ...otherLessonWords.value,
]);

const searchedCheatSheetWords = computed<DictionaryWord[]>(() => {
  const q = cheatSheetSearch.value.trim().toLowerCase();
  const base = allCheatSheetWords.value;
  if (q) {
    return base.filter(
      (w) =>
        w.word.toLowerCase().includes(q) ||
        w.translation.toLowerCase().includes(q) ||
        (w.pronunciation || "").toLowerCase().includes(q),
    );
  }
  if (cheatSheetSort.value === "alpha") {
    return [...base].sort((a, b) => a.word.localeCompare(b.word));
  }
  return base;
});

function openCheatSheet(ctx: CheatSheetContext) {
  cheatSheetContext.value = ctx;
  cheatSheetSearch.value = "";
  cheatSheetSort.value = "flow";
  cheatSheetTab.value = ctx.isExerciseStep && ctx.currentWordIds.length === 0 ? "rules" : "words";
  showCheatSheet.value = true;
}

watch(lessonId, () => {
  showCheatSheet.value = false;
  showFullTheory.value = false;
  cheatSheetSearch.value = "";
});

function formatPhoneticInline(body: string): string {
  // 1. Replace every `<term> /phon/` or `<term> [phon]` pair strictly in the target language script
  const phonPairRegex =
    langStore.targetLang === "id"
      ? /(^|[,;(:\s])([A-Za-z0-9-]+(?:[A-Za-z0-9\s.'"!?-]*?[A-Za-z0-9.'"!?])?)\s+(\/[^\s/]+(?:\s+[^\s/]+)*\/)/g
      : /(^|[,;(:\s])([А-Яа-яЁё]+(?:[А-Яа-яЁё0-9\s.'"!?-]*?[А-Яа-яЁё0-9.'"!?])?)\s+(\[[^\]]+\])/g;

  let res = body.replace(phonPairRegex, (_m, sep, rawTerm, phon) => {
    const term = rawTerm.trim();
    const safeSpeak = term.replace(/"/g, "&quot;");
    return `${sep}<strong class="theory-term">${term}</strong> <span class="theory-phonetic">${phon}</span> <button class="audio-btn-inline" data-word="${safeSpeak}" title="🔊">🔊</button>`;
  });

  // 2. Wrap parenthetical notes `(...)`
  res = res.replace(/(\([^)]+\))/g, '<span class="theory-note">$1</span>');

  // 3. Wrap translations following `</button>` (optionally after a note) + dash
  res = res.replace(
    /(<\/button>(?:\s*<span class="theory-note">.*?<\/span>)?\s*[-–—]\s*)((?:(?!<strong class="theory-term">).)+)/g,
    (_m, before, trans) => {
      const trimmedTrans = trans.replace(/[,;]\s*$/, "");
      const trailing = trans.slice(trimmedTrans.length);
      return `${before}<span class="theory-translation">${trimmedTrans}</span>${trailing}`;
    },
  );

  return res;
}

/**
 * Strips raw vocabulary bullet lists ("- word /phon/ - translation") and their
 * orphaned section headings so the lesson starts with minimal, approachable rules
 * instead of an intimidating wall of words to memorize.
 */
function extractBriefTheoryText(text: string): string {
  const lines = text.split("\n");
  const sections: { heading: string | null; body: string[] }[] = [];
  let current: { heading: string | null; body: string[] } = { heading: null, body: [] };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const bulletMatch = trimmed.match(/^[-–—•]\s+(.*)$/);
    const hasPhon = /(\/[^\s/]+(?:\s+[^\s/]+)*\/|\[[^\]]+\])/.test(trimmed);
    const isIndented = /^\s{2,}/.test(rawLine);
    const isHeading =
      !bulletMatch &&
      !isIndented &&
      trimmed.endsWith(":") &&
      !/[А-Яа-яЁёA-Za-z]\.\s+[А-ЯЁA-Z]/.test(trimmed);

    if (isHeading) {
      if (current.body.length > 0) sections.push(current);
      current = { heading: rawLine, body: [] };
      continue;
    }

    // Skip dictionary-style vocabulary list items on the brief start screen
    if (bulletMatch && hasPhon) {
      continue;
    }

    current.body.push(rawLine);
  }
  if (current.body.length > 0) sections.push(current);

  const kept: string[] = [];
  for (const sec of sections) {
    if (sec.heading) kept.push(sec.heading);
    kept.push(...sec.body);
  }
  return kept.join("\n");
}

const briefTheoryHtml = computed(() => {
  const brief = extractBriefTheoryText(lesson.value?.content?.theory || "");
  return brief ? renderTheory(brief) : "";
});

const hasHiddenVocabInTheory = computed(() => {
  const full = (lesson.value?.content?.theory || "").trim();
  const brief = extractBriefTheoryText(full).trim();
  return full.length > brief.length + 40;
});

function renderTheory(text: string): string {
  const blocks: string[] = [];

  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const isIndented = /^\s{2,}/.test(line);
    const hasPhon = /(\/[^\s/]+(?:\s+[^\s/]+)*\/|\[[^\]]+\])/.test(trimmed);
    const bulletMatch = trimmed.match(/^[-–—•]\s+(.*)$/);
    const numberedRuleMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);

    // Category 1: Section heading (non-bullet, non-indented, ends with ':', not multi-sentence)
    const isHeading =
      !bulletMatch &&
      !isIndented &&
      trimmed.endsWith(":") &&
      !/[А-Яа-яЁёA-Za-z]\.\s+[А-ЯЁA-Z]/.test(trimmed);

    if (isHeading) {
      const content = hasPhon
        ? formatPhoneticInline(trimmed)
        : trimmed.replace(/(\([^)]+\))/g, '<span class="theory-note">$1</span>');
      blocks.push(`<div class="theory-heading">${content}</div>`);
      continue;
    }

    // Category 2: Vocabulary / example bullet with phonetics
    if (bulletMatch && hasPhon) {
      const subClass = isIndented ? " theory-subitem" : "";
      blocks.push(
        `<div class="theory-item${subClass}"><span class="theory-bullet">•</span><span class="theory-item-body">${formatPhoneticInline(bulletMatch[1])}</span></div>`,
      );
      continue;
    }

    // Category 3a: Rule / schema bullet without phonetics
    if (bulletMatch) {
      const subClass = isIndented ? " theory-subitem" : "";
      let body = bulletMatch[1].replace(/\*\*(.*?)\*\*/g, '<strong class="theory-term">$1</strong>');
      body = body.replace(/(\([^)]+\))/g, '<span class="theory-note">$1</span>');
      body = body.replace(
        /^([A-Za-zА-Яа-яЁёÀ-ÿ0-9\s.'"-]+?)(\s*(?::|\s[-–—])\s*)(.+)$/,
        '<strong class="theory-term">$1</strong>$2<span class="theory-translation">$3</span>',
      );
      blocks.push(
        `<div class="theory-item theory-rule-item${subClass}"><span class="theory-bullet">•</span><span class="theory-item-body">${body}</span></div>`,
      );
      continue;
    }

    // Category 3b: Numbered rule / instruction (not ending in ':')
    if (numberedRuleMatch) {
      const num = numberedRuleMatch[1];
      let body = hasPhon
        ? formatPhoneticInline(numberedRuleMatch[2])
        : numberedRuleMatch[2]
            .replace(/\*\*(.*?)\*\*/g, '<strong class="theory-term">$1</strong>')
            .replace(/(\([^)]+\))/g, '<span class="theory-note">$1</span>');
      blocks.push(
        `<div class="theory-numbered-rule"><span class="theory-num">${num}</span><span class="theory-item-body">${body}</span></div>`,
      );
      continue;
    }

    // Category 4: Prose / explanatory paragraph
    const prose = hasPhon
      ? formatPhoneticInline(trimmed)
      : trimmed
          .replace(/\*\*(.*?)\*\*/g, '<strong class="theory-term">$1</strong>')
          .replace(/(\([^)]+\))/g, '<span class="theory-note">$1</span>');
    blocks.push(`<p class="theory-prose">${prose}</p>`);
  }

  return blocks.join("");
}

function findTopLevelDash(str: string): { index: number; length: number } | null {
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
    else if (depth === 0) {
      const rest = str.slice(i);
      const m = rest.match(/^\s+[—–-]\s+/);
      if (m) return { index: i, length: m[0].length };
    }
  }
  return null;
}

function isSpeakableTargetTerm(term: string): boolean {
  const clean = term.replace(/\([^)]*\)/g, "").trim();
  if (!clean || /\bvs\b/i.test(clean)) return false;
  if (langStore.targetLang === "id") {
    return /[A-Za-z]/.test(clean) && !/[А-Яа-яЁё]/.test(clean);
  }
  return /[А-Яа-яЁё]/.test(clean);
}

function renderKeyPoint(point: string): string {
  const dash = findTopLevelDash(point);

  // Category KP-3: Plain statement without top-level dash
  if (!dash) {
    return point.replace(/(\([^)]+\))/g, '<span class="theory-note">$1</span>');
  }

  const term = point.slice(0, dash.index).trim();
  const rest = point.slice(dash.index + dash.length).trim();
  const speakableTerm = isSpeakableTargetTerm(term);
  const speakBtn = speakableTerm
    ? ` <button class="audio-btn-inline" data-word="${term.replace(/\([^)]*\)/g, "").trim().replace(/"/g, "&quot;")}" title="🔊">🔊</button>`
    : "";

  const exampleMatch = rest.match(/\(([^()]+)\)$/);
  if (exampleMatch) {
    const desc = rest.slice(0, exampleMatch.index).trim();
    const rawExamples = exampleMatch[1];

    // Category KP-1: Rule with `Phrase — translation` example chips in parentheses
    if (/\s+[—–-]\s+/.test(rawExamples)) {
      const formattedExamples = rawExamples
        .split(/;\s*|,\s*(?=[A-ZА-Яa-zа-я])/g)
        .map((ex) => {
          const parts = ex.split(/\s+[—–-]\s+/);
          if (parts.length >= 2) {
            const phrase = parts[0].trim();
            const tr = parts.slice(1).join(" — ").trim();
            const safePhrase = phrase.replace(/"/g, "&quot;");
            return `<span class="kp-ex-item"><span class="kp-ex-phrase">${phrase}</span> <button class="audio-btn-inline" data-word="${safePhrase}" title="🔊">🔊</button> <span class="kp-ex-sep">—</span> <span class="kp-ex-tr">${tr}</span></span>`;
          }
          return `<span class="kp-ex-item">${ex}</span>`;
        })
        .join('<span class="kp-ex-delim">; </span>');

      const descHtml = desc
        ? `<span class="kp-desc">${desc.replace(/(\([^)]+\))/g, '<span class="theory-note">$1</span>')}</span> `
        : "";
      return `<strong class="kp-term">${term}</strong>${speakBtn} <span class="kp-sep">—</span> ${descHtml}<span class="kp-examples">(${formattedExamples})</span>`;
    }

    // Category KP-2a: Phrase/term + translation + parenthetical note
    const restClass = speakableTerm ? "kp-trans" : "kp-desc";
    const descHtml = desc
      ? `<span class="${restClass}">${desc.replace(/(\([^)]+\))/g, '<span class="theory-note">$1</span>')}</span> `
      : "";
    return `<strong class="kp-term">${term}</strong>${speakBtn} <span class="kp-sep">—</span> ${descHtml}<span class="theory-note">(${rawExamples})</span>`;
  }

  // Category KP-2b: Phrase/term + translation or rule + description
  const restClass = speakableTerm ? "kp-trans" : "kp-desc";
  const formattedRest = rest.replace(/(\([^)]+\))/g, '<span class="theory-note">$1</span>');
  return `<strong class="kp-term">${term}</strong>${speakBtn} <span class="kp-sep">—</span> <span class="${restClass}">${formattedRest}</span>`;
}

function onTheoryClick(e: MouseEvent) {
  const target = e.target as HTMLElement;
  if (target.classList.contains("audio-btn-inline")) {
    const word = target.getAttribute("data-word");
    if (word) speak(word);
  }
}

function navigateLesson(id: number) {
  router.push(`/${langStore.interfaceLang}/${langStore.targetLang}/lesson/${id}`);
}

function backToCourse() {
  router.push(`/${langStore.interfaceLang}/${langStore.targetLang}`);
}

const flowPlayerRef = ref<InstanceType<typeof FlowSessionPlayer> | null>(null);

const validSteps: LessonStep[] = ["theory", "exercises"];

function scrollToLessonTop() {
  nextTick(() => {
    const targetElement =
      document.querySelector(".lesson-stepper") || document.querySelector(".lesson-content");
    if (targetElement) {
      const headerOffset = 80;
      const elementPosition = targetElement.getBoundingClientRect().top;
      const offsetPosition = elementPosition + window.pageYOffset - headerOffset;
      window.scrollTo({
        top: Math.max(0, offsetPosition),
        behavior: "smooth",
      });
    }
  });
}

function goToStep(step: LessonStep) {
  currentStep.value = step;
  if (route.query.step !== step) {
    router.push({ path: route.path, query: { ...route.query, step } });
  }
  scrollToLessonTop();
}

watch(
  [lessonId, () => route.query.step],
  ([_id, qStep]) => {
    if (typeof qStep === "string" && validSteps.includes(qStep as LessonStep)) {
      currentStep.value = qStep as LessonStep;
    } else if (lesson.value) {
      router.replace({ path: route.path, query: { ...route.query, step: currentStep.value } });
    }
  },
  { immediate: true },
);

function resetLessonProgress() {
  progressStore.resetLessonProgress(lessonId.value);
  flowPlayerRef.value?.restart();
}
</script>

<template>
  <div class="lesson-view" v-if="lesson">
    <LessonHeader
      :lesson="lesson"
      :prevLesson="prevLesson"
      :nextLesson="nextLesson"
      :isCompleted="isCompleted"
      :wordCount="lessonWords.length"
      :exerciseCount="lessonExercises.length"
      :compact="true"
      :currentStep="currentStep"
      :memorySummary="lessonMemorySummary"
      @navigate="navigateLesson"
      @back-to-course="backToCourse"
      @toggle-step="goToStep"
    />

    <main class="lesson-content">
      <!-- STEP 1: UNIFIED FLOW PRACTICE (Practice-First — start immediately, no word wall) -->
      <section v-if="currentStep === 'exercises'" class="exercises-section fade-in">
        <div v-if="lesson.id === 17 && isCompleted" class="completion-card fade-in">
          <div class="completion-badge"><i class="pi pi-trophy"></i></div>
          <h2>{{ $t('exercise.completion.title') }}</h2>
          <p>{{ $t('lesson.successMessage') }}</p>
          <div class="completion-actions">
            <button class="btn btn-primary" @click="backToCourse">
              {{ $t('lesson.backToCourse') }}
            </button>
            <button class="btn btn-outline" @click="resetLessonProgress">
              {{ $t('lesson.resetLessonProgress') }}
            </button>
          </div>
        </div>

        <AIChatView v-else-if="lesson.id === 17" :lessonMode="true" />

        <FlowSessionPlayer
          v-else
          ref="flowPlayerRef"
          :lesson-id="lesson.id"
          :lesson-word-ids="lessonWordIds"
          :lesson-exercises="lessonExercises"
          :lesson-key-points="lesson.content.keyPoints"
          :has-next-lesson="Boolean(nextLesson)"
          @open-cheatsheet="openCheatSheet"
          @open-theory="goToStep('theory')"
          @next-lesson="nextLesson && navigateLesson(nextLesson.id)"
        />
      </section>

      <!-- STEP 2: CONSOLIDATION THEORY & GRAMMAR REVIEW (End of lesson) -->
      <section v-if="currentStep === 'theory'" class="theory-section fade-in">
        <div class="content-card">
          <div class="step-card-header">
            <h2>{{ $t('flow.stepReviewTheory') }}</h2>
            <span class="step-hint">{{ $t('flow.reviewTheoryHint') }}</span>
          </div>

          <div v-if="lesson.content.keyPoints?.length" class="key-points">
            <h3>{{ $t('lesson.keyPoints') }}</h3>
            <ul class="key-points-list" @click="onTheoryClick">
              <li
                v-for="(point, index) in lesson.content.keyPoints"
                :key="index"
                class="key-point-item"
                v-html="renderKeyPoint(point)"
              ></li>
            </ul>
          </div>

          <div
            v-if="briefTheoryHtml"
            class="theory-text"
            @click="onTheoryClick"
            v-html="briefTheoryHtml"
          ></div>

          <div v-if="previewExamples.length > 0" class="inline-examples-box">
            <h3>{{ $t('flow.quickExamples') }}</h3>
            <div class="examples-grid">
              <div
                v-for="(example, index) in previewExamples"
                :key="index"
                class="example-card"
              >
                <div class="example-indonesian">
                  <span class="example-term">{{ example.indonesian }}</span>
                  <button
                    class="audio-btn-sm"
                    @click.stop="speak(example.indonesian)"
                    :title="$t('sound.toggle')"
                    type="button"
                  >
                    🔊
                  </button>
                  <span class="example-phonetic" v-if="example.indonesian">
                    {{ transcribe(example.indonesian, langStore.targetLang === 'id' ? 'id' : 'ru') }}
                  </span>
                </div>
                <div class="example-russian">{{ example.russian }}</div>
              </div>
            </div>
          </div>

          <div class="brief-theory-cta">
            <button
              class="btn btn-primary btn-lg"
              @click="goToStep('exercises')"
              type="button"
            >
              <i class="pi pi-bolt"></i>
              <span>{{ $t('flow.summary.morePractice') }}</span>
            </button>
            <button
              v-if="nextLesson"
              class="btn btn-secondary btn-lg"
              @click="navigateLesson(nextLesson.id)"
              type="button"
            >
              <span>{{ $t('exercise.completion.nextLesson') }}</span>
              <i class="pi pi-arrow-right"></i>
            </button>
          </div>

          <div v-if="hasHiddenVocabInTheory" class="full-ref-toggle-wrap">
            <button
              class="full-ref-toggle-btn"
              type="button"
              @click="showFullTheory = !showFullTheory"
            >
              <i :class="showFullTheory ? 'pi pi-chevron-up' : 'pi pi-chevron-down'"></i>
              <span>{{ $t(showFullTheory ? 'flow.hideFullRef' : 'flow.showFullRef') }}</span>
            </button>

            <div
              v-if="showFullTheory"
              class="theory-text full-ref-body"
              @click="onTheoryClick"
              v-html="renderTheory(lesson?.content?.theory || '')"
            ></div>
          </div>
        </div>
      </section>
    </main>

    <!-- Smart Context-Aware Cheat Sheet Dialog -->
    <PDialog
      v-model:visible="showCheatSheet"
      modal
      :header="$t('flow.cheatSheetTitle', { id: lesson.id })"
      :style="{ width: '680px', maxWidth: '94vw' }"
    >
      <div class="cheatsheet-body">
        <!-- Spotlight: Current word(s) on the active flow step -->
        <div v-if="currentStepWords.length > 0" class="cs-spotlight">
          <div class="cs-spotlight-label">
            <i class="pi pi-bolt"></i>
            <span>{{ $t('flow.cs.currentNow') }}</span>
          </div>
          <div
            v-for="word in currentStepWords"
            :key="word.id"
            class="cs-spotlight-card"
          >
            <div class="cs-spot-top">
              <div class="cs-spot-word-group">
                <strong class="cs-spot-word">{{ word.word }}</strong>
                <span v-if="word.pronunciation" class="cs-phon">{{ word.pronunciation }}</span>
                <button
                  class="audio-btn-inline"
                  type="button"
                  @click="speak(word.word)"
                  :title="$t('sound.toggle')"
                >
                  🔊
                </button>
              </div>
              <span class="cs-dots">
                <span
                  v-for="n in 5"
                  :key="n"
                  class="cs-dot"
                  :class="{ filled: n <= progressStore.getWordMemoryLevel(word.id) }"
                ></span>
              </span>
            </div>
            <div class="cs-spot-translation">{{ cleanFlowTranslation(word.translation) }}</div>
            <div v-if="word.examples?.[0]" class="cs-spot-example">
              <span class="cs-ex-sent">
                <template
                  v-for="(part, pIdx) in highlightFocusWordsInSentence(
                    word.examples[0].sentence,
                    [word.word],
                  )"
                  :key="pIdx"
                >
                  <strong v-if="part.bold" class="cs-ex-focus">{{ part.text }}</strong>
                  <span v-else>{{ part.text }}</span>
                </template>
              </span>
              <button
                class="audio-btn-inline"
                type="button"
                @click="speak(word.examples[0].sentence)"
              >
                🔊
              </button>
              <span class="cs-ex-tr">— {{ cleanFlowTranslation(word.examples[0].translation) }}</span>
            </div>
          </div>
        </div>

        <!-- Tabs: Words | Rules -->
        <div class="cs-tabs">
          <button
            class="cs-tab-btn"
            :class="{ active: cheatSheetTab === 'words' }"
            type="button"
            @click="cheatSheetTab = 'words'"
          >
            <i class="pi pi-book"></i>
            <span>{{ $t('flow.cs.tabWords') }}</span>
            <span class="cs-tab-count">{{ allCheatSheetWords.length }}</span>
          </button>
          <button
            class="cs-tab-btn"
            :class="{ active: cheatSheetTab === 'rules' }"
            type="button"
            @click="cheatSheetTab = 'rules'"
          >
            <i class="pi pi-lightbulb"></i>
            <span>{{ $t('flow.cs.tabRules') }}</span>
          </button>
        </div>

        <!-- TAB 1: Ordered & Searchable Words -->
        <div v-if="cheatSheetTab === 'words'" class="cs-words-panel">
          <div class="cs-controls-row">
            <div class="cs-search-wrap">
              <i class="pi pi-search"></i>
              <input
                v-model="cheatSheetSearch"
                type="text"
                class="cs-search-input"
                :placeholder="$t('flow.cs.searchPlaceholder')"
              />
              <button
                v-if="cheatSheetSearch"
                class="cs-search-clear"
                type="button"
                @click="cheatSheetSearch = ''"
              >
                ×
              </button>
            </div>

            <div v-if="!cheatSheetSearch.trim()" class="cs-sort-toggle">
              <button
                class="cs-sort-btn"
                :class="{ active: cheatSheetSort === 'flow' }"
                type="button"
                @click="cheatSheetSort = 'flow'"
              >
                {{ $t('flow.cs.sortFlow') }}
              </button>
              <button
                class="cs-sort-btn"
                :class="{ active: cheatSheetSort === 'alpha' }"
                type="button"
                @click="cheatSheetSort = 'alpha'"
              >
                {{ $t('flow.cs.sortAlpha') }}
              </button>
            </div>
          </div>

          <!-- Search Results or Alphabetical Flat List -->
          <div
            v-if="cheatSheetSearch.trim() || cheatSheetSort === 'alpha'"
            class="cs-word-list"
          >
            <div v-if="searchedCheatSheetWords.length === 0" class="cs-empty">
              {{ $t('flow.cs.noMatches') }}
            </div>
            <div
              v-for="word in searchedCheatSheetWords"
              :key="word.id"
              class="cs-word-row"
              :class="{ 'is-current': cheatSheetContext.currentWordIds.includes(word.id) }"
            >
              <div class="cs-row-main">
                <button class="audio-btn-sm" type="button" @click="speak(word.word)">🔊</button>
                <strong class="cs-row-word">{{ word.word }}</strong>
                <span v-if="word.pronunciation" class="cs-phon">{{ word.pronunciation }}</span>
                <span class="cs-row-tr">— {{ cleanFlowTranslation(word.translation) }}</span>
              </div>
              <span class="cs-dots">
                <span
                  v-for="n in 5"
                  :key="n"
                  class="cs-dot"
                  :class="{ filled: n <= progressStore.getWordMemoryLevel(word.id) }"
                ></span>
              </span>
            </div>
          </div>

          <!-- Flow-Ordered Grouped List (Session Words -> Rest of Lesson) -->
          <template v-else>
            <div v-if="sessionWordsFiltered.length > 0" class="cs-group">
              <div class="cs-group-title">{{ $t('flow.cs.inThisSession') }}</div>
              <div class="cs-word-list">
                <div
                  v-for="word in sessionWordsFiltered"
                  :key="word.id"
                  class="cs-word-row is-session"
                >
                  <div class="cs-row-main">
                    <button class="audio-btn-sm" type="button" @click="speak(word.word)">🔊</button>
                    <strong class="cs-row-word">{{ word.word }}</strong>
                    <span v-if="word.pronunciation" class="cs-phon">{{ word.pronunciation }}</span>
                    <span class="cs-row-tr">— {{ cleanFlowTranslation(word.translation) }}</span>
                  </div>
                  <span class="cs-dots">
                    <span
                      v-for="n in 5"
                      :key="n"
                      class="cs-dot"
                      :class="{ filled: n <= progressStore.getWordMemoryLevel(word.id) }"
                    ></span>
                  </span>
                </div>
              </div>
            </div>

            <div v-if="otherLessonWords.length > 0" class="cs-group">
              <div class="cs-group-title">{{ $t('flow.cs.otherLessonWords') }}</div>
              <div class="cs-word-list">
                <div
                  v-for="word in otherLessonWords"
                  :key="word.id"
                  class="cs-word-row"
                >
                  <div class="cs-row-main">
                    <button class="audio-btn-sm" type="button" @click="speak(word.word)">🔊</button>
                    <strong class="cs-row-word">{{ word.word }}</strong>
                    <span v-if="word.pronunciation" class="cs-phon">{{ word.pronunciation }}</span>
                    <span class="cs-row-tr">— {{ cleanFlowTranslation(word.translation) }}</span>
                  </div>
                  <span class="cs-dots">
                    <span
                      v-for="n in 5"
                      :key="n"
                      class="cs-dot"
                      :class="{ filled: n <= progressStore.getWordMemoryLevel(word.id) }"
                    ></span>
                  </span>
                </div>
              </div>
            </div>
          </template>
        </div>

        <!-- TAB 2: Concise Grammar Rules & Key Points (no word-list wall) -->
        <div v-else class="cs-rules-panel">
          <div v-if="lesson.content.keyPoints?.length" class="key-points cs-key-points">
            <h3>{{ $t('lesson.keyPoints') }}</h3>
            <ul class="key-points-list" @click="onTheoryClick">
              <li
                v-for="(point, index) in lesson.content.keyPoints"
                :key="index"
                class="key-point-item"
                v-html="renderKeyPoint(point)"
              ></li>
            </ul>
          </div>
          <div
            v-if="briefTheoryHtml"
            class="theory-text"
            @click="onTheoryClick"
            v-html="briefTheoryHtml"
          ></div>
          <div
            v-else-if="!lesson.content.keyPoints?.length"
            class="theory-text"
            @click="onTheoryClick"
            v-html="renderTheory(lesson?.content?.theory || '')"
          ></div>
        </div>
      </div>
    </PDialog>

    <!-- STEP NAVIGATION FOOTER (only for theory fallback omitted since CTA is inside card) -->
  </div>

  <div v-else class="not-found content-card">
    <h2>{{ $t('lesson.notFound.title') }}</h2>
    <p>{{ $t('lesson.notFound.message', { id: lessonId }) }}</p>
    <button class="btn btn-primary" @click="backToCourse">
      {{ $t('lesson.notFound.goHome') }}
    </button>
  </div>
</template>

<style scoped>
.lesson-view {
  max-width: 1140px;
  margin: 0 auto;
}

@media (min-width: 1024px) {
  .lesson-view {
    display: grid;
    grid-template-columns: 268px minmax(0, 1fr);
    gap: 1.5rem;
    align-items: start;
  }

  .lesson-view > :deep(.lesson-header) {
    position: sticky;
    top: 1rem;
    margin-bottom: 0;
  }

  .lesson-content {
    min-width: 0;
  }
}

.step-card-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
  margin-bottom: 1.25rem;
}

.step-card-header h2 {
  margin-bottom: 0;
}

.step-hint {
  font-size: 0.85rem;
  color: var(--muted);
}

.theory-text {
  line-height: 1.75;
  color: var(--text);
  margin-bottom: 2rem;
  font-size: 1.03rem;
}

.theory-text :deep(.theory-prose) {
  margin: 0 0 0.85rem 0;
  color: var(--text);
}

.theory-text :deep(.theory-item),
.theory-text :deep(.theory-numbered-rule) {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  margin-bottom: 0.32rem;
}

.theory-text :deep(.theory-subitem) {
  padding-left: 1.15rem;
}

.theory-text :deep(.theory-bullet) {
  color: var(--primary);
  font-weight: 700;
  flex-shrink: 0;
}

.theory-text :deep(.theory-num) {
  color: var(--primary);
  font-weight: 700;
  flex-shrink: 0;
  min-width: 1.3rem;
}

.theory-text :deep(.theory-item-body) {
  flex: 1;
}

.theory-text :deep(.theory-term) {
  color: var(--text-h);
  font-weight: 600;
}

.theory-text :deep(.theory-phonetic) {
  color: var(--muted);
  font-style: italic;
  font-size: 0.94em;
}

.theory-text :deep(.theory-translation) {
  color: var(--translation-color);
  font-weight: 500;
}

.theory-text :deep(.theory-note) {
  color: var(--muted);
  font-style: italic;
  font-size: 0.94em;
}

.theory-text :deep(.theory-heading) {
  font-family: var(--font-display);
  font-size: 1.08rem;
  font-weight: 700;
  color: var(--text-h);
  margin-top: 1.35rem;
  margin-bottom: 0.5rem;
  border-left: 3px solid var(--primary);
  padding-left: 0.65rem;
  display: block;
}

.theory-text :deep(.theory-heading:first-child) {
  margin-top: 0;
}

.theory-text :deep(.theory-heading .theory-translation) {
  font-weight: 500;
}

.key-points {
  margin-top: 2rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--border);
}

.key-points h3 {
  font-size: 1.18rem;
  margin-bottom: 1rem;
}

.key-points-list {
  list-style: none;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.key-point-item {
  font-size: 0.98rem;
  padding: 0.65rem 0.9rem;
  background: var(--bg-subtle);
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  border-left: 3px solid var(--primary);
  display: flex;
  align-items: baseline;
  gap: 0.45rem;
  flex-wrap: wrap;
}

.key-point-item :deep(.kp-term) { color: var(--text-h); font-weight: 600; }
.key-point-item :deep(.kp-sep) { color: var(--muted); }
.key-point-item :deep(.kp-desc) { color: var(--text); }
.key-point-item :deep(.kp-examples) { color: var(--muted); font-size: 0.95em; }
.key-point-item :deep(.kp-ex-item) {
  display: inline-flex;
  align-items: baseline;
  gap: 0.3rem;
  padding: 0.12rem 0.45rem;
  background: var(--bg-card);
  border-radius: 6px;
  border: 1px solid var(--border);
}
.key-point-item :deep(.kp-ex-phrase) { color: var(--text-h); font-weight: 600; font-style: italic; }
.key-point-item :deep(.kp-ex-sep) { color: var(--muted); font-size: 0.85em; }
.key-point-item :deep(.kp-ex-tr),
.key-point-item :deep(.kp-trans) { color: var(--translation-color); font-weight: 500; }
.key-point-item :deep(.kp-ex-delim) { color: var(--muted); margin-right: 0.2rem; }

/* Vocabulary Step */
.vocab-header-bar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
  margin-bottom: 1.4rem;
}

.vocab-header-bar h2 {
  margin-bottom: 0.2rem;
}

.vocab-subtitle {
  margin: 0;
  font-size: 0.9rem;
  color: var(--muted);
}

.vocab-toolbar {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.lesson-vocab-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 0.85rem;
}

.lesson-word-card {
  padding: 1rem 1.1rem;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1.5px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  transition: border-color 0.18s ease, transform 0.18s ease, box-shadow 0.18s ease;
}

.lesson-word-card.interactive {
  cursor: pointer;
}

.lesson-word-card.interactive:hover {
  border-color: var(--primary);
  transform: translateY(-1px);
}

.lesson-word-card.learned {
  border-color: rgba(22, 163, 74, 0.35);
}

.lw-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
}

.lw-word-group {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.lw-word {
  font-family: var(--font-display);
  font-size: 1.08rem;
  font-weight: 700;
  color: var(--text-h);
}

.lw-actions {
  display: flex;
  gap: 0.2rem;
  flex-shrink: 0;
}

.lw-icon-btn {
  width: 28px;
  height: 28px;
  border-radius: 999px;
  border: none;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 0.88rem;
  transition: all 0.15s ease;
}

.lw-icon-btn:hover {
  background: var(--bg-card);
  color: var(--text-h);
}

.lw-icon-btn.active {
  color: var(--warning);
}

.lw-icon-btn.learned-btn.active {
  color: var(--success);
}

.lw-pron {
  font-size: 0.84rem;
  color: var(--muted);
  font-style: italic;
}

.lw-translation {
  font-size: 0.96rem;
  color: var(--translation-color);
  font-weight: 500;
  transition: filter 0.2s ease, opacity 0.2s ease;
}

.blurred {
  filter: blur(7px);
  opacity: 0.35;
  user-select: none;
}

.reveal-hint {
  font-size: 0.76rem;
  color: var(--muted);
}

/* Examples Step */
.examples-grid {
  display: grid;
  gap: 0.85rem;
}

.example-card {
  background: var(--bg-subtle);
  border-radius: var(--radius-md);
  padding: 1.15rem 1.35rem;
  border: 1px solid var(--border);
  border-left: 3.5px solid var(--primary);
  transition: transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease;
}

.example-card.interactive {
  cursor: pointer;
}

.example-card:hover {
  transform: translateX(2px);
  box-shadow: var(--shadow-xs);
}

.example-indonesian {
  font-size: 1.12rem;
  font-weight: 600;
  color: var(--text-h);
  margin-bottom: 0.35rem;
  display: flex;
  align-items: center;
  gap: 0.45rem;
  flex-wrap: wrap;
}

.example-term {
  color: var(--text-h);
  font-weight: 600;
}

.example-phonetic {
  font-size: 0.9rem;
  color: var(--muted);
  font-style: italic;
  font-weight: 400;
}

.example-russian {
  font-size: 1.02rem;
  color: var(--translation-color);
  font-weight: 500;
  margin-bottom: 0.25rem;
  transition: filter 0.2s ease, opacity 0.2s ease;
}

.example-notes {
  font-size: 0.9rem;
  color: var(--muted);
  font-style: italic;
}

/* Footer navigation */
.lesson-footer {
  margin-top: 1.75rem;
}

.step-navigation-buttons {
  width: 100%;
}

.single-next {
  display: flex;
  justify-content: flex-end;
}

.split-buttons {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
}

/* Completion card */
.completion-card {
  text-align: center;
  padding: 2.5rem 2rem;
  background: var(--bg-card);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.85rem;
}

.completion-badge {
  width: 64px;
  height: 64px;
  border-radius: 999px;
  background: var(--success-soft);
  color: var(--success);
  font-size: 2rem;
  display: flex;
  align-items: center;
  justify-content: center;
}

.completion-card h2 {
  font-size: 1.75rem;
  margin: 0;
}

.completion-card p {
  font-size: 1rem;
  color: var(--text);
  margin: 0;
  max-width: 480px;
}

.completion-summary-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.45rem 1rem;
  border-radius: 999px;
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 0.88rem;
  font-weight: 600;
}

.completion-actions {
  display: flex;
  gap: 0.75rem;
  justify-content: center;
  flex-wrap: wrap;
  margin-top: 0.5rem;
}

.inline-examples-box {
  margin-top: 1.5rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--border);
}

.inline-examples-box h3 {
  font-size: 1rem;
  color: var(--text-h);
  margin: 0 0 0.75rem;
}

.cheatsheet-body {
  max-height: 74vh;
  overflow-y: auto;
  padding-right: 0.2rem;
  display: flex;
  flex-direction: column;
  gap: 0.95rem;
}

.cs-spotlight {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.cs-spotlight-label {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.74rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--primary);
}

.cs-spotlight-card {
  padding: 0.85rem 1rem;
  border-radius: var(--radius-md);
  background: var(--primary-soft);
  border: 1.5px solid rgba(99, 102, 241, 0.38);
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.cs-spot-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
}

.cs-spot-word-group {
  display: flex;
  align-items: baseline;
  gap: 0.45rem;
  flex-wrap: wrap;
}

.cs-spot-word {
  font-size: 1.25rem;
  font-weight: 800;
  color: var(--text-h);
}

.cs-spot-translation {
  font-size: 0.98rem;
  font-weight: 600;
  color: var(--text-h);
}

.cs-spot-example {
  margin-top: 0.25rem;
  padding-top: 0.4rem;
  border-top: 1px dashed rgba(99, 102, 241, 0.25);
  font-size: 0.84rem;
  line-height: 1.4;
}

.cs-ex-sent {
  font-weight: 400;
  color: var(--text);
}

.cs-ex-focus {
  font-weight: 700;
  color: var(--text-h);
}

.cs-ex-tr {
  color: var(--muted);
}

.cs-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.45rem;
  padding: 0.28rem;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
}

.cs-tab-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.42rem;
  padding: 0.5rem 0.75rem;
  border-radius: calc(var(--radius-md) - 3px);
  border: none;
  background: transparent;
  color: var(--muted);
  font-size: 0.88rem;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.16s ease;
}

.cs-tab-btn.active {
  background: var(--bg-card);
  color: var(--primary);
  box-shadow: var(--shadow-sm);
}

.cs-tab-count {
  font-size: 0.72rem;
  padding: 0.08rem 0.45rem;
  border-radius: 999px;
  background: var(--bg-subtle);
  color: var(--muted);
}

.cs-tab-btn.active .cs-tab-count {
  background: var(--primary-soft);
  color: var(--primary);
}

.cs-words-panel {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}

.cs-controls-row {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  flex-wrap: wrap;
}

.cs-search-wrap {
  position: relative;
  flex: 1;
  min-width: 180px;
  display: flex;
  align-items: center;
}

.cs-search-wrap i {
  position: absolute;
  left: 0.7rem;
  font-size: 0.85rem;
  color: var(--muted);
  pointer-events: none;
}

.cs-search-input {
  width: 100%;
  padding: 0.48rem 2rem 0.48rem 2.1rem;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text-h);
  font-size: 0.88rem;
  outline: none;
  transition: border-color 0.16s ease;
}

.cs-search-input:focus {
  border-color: var(--primary);
  background: var(--bg-card);
}

.cs-search-clear {
  position: absolute;
  right: 0.45rem;
  border: none;
  background: transparent;
  color: var(--muted);
  font-size: 1.1rem;
  cursor: pointer;
  padding: 0 0.25rem;
}

.cs-sort-toggle {
  display: inline-flex;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  padding: 2px;
}

.cs-sort-btn {
  border: none;
  background: transparent;
  color: var(--muted);
  font-size: 0.78rem;
  font-weight: 600;
  padding: 0.32rem 0.6rem;
  border-radius: calc(var(--radius-sm) - 2px);
  cursor: pointer;
}

.cs-sort-btn.active {
  background: var(--bg-card);
  color: var(--primary);
  box-shadow: var(--shadow-sm);
}

.cs-group {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.cs-group-title {
  font-size: 0.74rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--muted);
  padding-left: 0.2rem;
}

.cs-word-list {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.cs-word-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  padding: 0.5rem 0.7rem;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
}

.cs-word-row.is-session {
  background: var(--bg-card);
  border-color: rgba(99, 102, 241, 0.28);
}

.cs-word-row.is-current {
  background: var(--primary-soft);
  border-color: var(--primary);
}

.cs-row-main {
  display: flex;
  align-items: baseline;
  gap: 0.38rem;
  flex-wrap: wrap;
  min-width: 0;
  flex: 1;
}

.cs-row-word {
  font-size: 0.94rem;
  color: var(--text-h);
}

.cs-phon {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 0.78rem;
  color: var(--muted);
}

.cs-row-tr {
  font-size: 0.88rem;
  color: var(--text);
}

.cs-dots {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.cs-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--border);
}

.cs-dot.filled {
  background: var(--success);
}

.cs-empty {
  text-align: center;
  padding: 1.25rem;
  color: var(--muted);
  font-size: 0.9rem;
}

.cs-rules-panel {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.cs-key-points {
  margin-top: 0;
}

.brief-theory-cta {
  display: flex;
  justify-content: center;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-top: 1.5rem;
}

.brief-theory-cta .btn {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}

.full-ref-toggle-wrap {
  margin-top: 1.25rem;
  padding-top: 1rem;
  border-top: 1px dashed var(--border);
  text-align: center;
}

.full-ref-toggle-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  background: transparent;
  border: none;
  color: var(--muted);
  font-size: 0.84rem;
  font-weight: 600;
  cursor: pointer;
  padding: 0.35rem 0.7rem;
  border-radius: var(--radius-sm);
  transition: color 0.16s ease, background 0.16s ease;
}

.full-ref-toggle-btn:hover {
  color: var(--primary);
  background: var(--primary-soft);
}

.full-ref-body {
  text-align: left;
  margin-top: 1rem;
}

.not-found {
  text-align: center;
  padding: 3rem 2rem;
}

@media (max-width: 768px) {
  .single-next .btn,
  .split-buttons .btn {
    width: 100%;
  }

  .split-buttons {
    flex-direction: column-reverse;
  }

  .completion-actions {
    flex-direction: column;
    width: 100%;
  }

  .completion-actions .btn {
    width: 100%;
  }
}
</style>
