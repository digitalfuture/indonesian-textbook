<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from "vue";
import { useProgressStore } from "../../stores/progress";
import { useLanguageStore } from "../../stores/language";
import { useVocabulary } from "../../composables/useVocabulary";
import { useSpeech } from "../../composables/useSpeech";
import { useSound } from "../../composables/useSound";
import {
  evaluateTrafficLightText,
  evaluateTrafficLightBuild,
  type CharHighlightPart,
  type BuildNearMissKind,
} from "../../utils/textMatch";
import {
  cleanFlowTranslation,
  extractExerciseFocusTerms,
  findMatchingGrammarRule,
  findMorphologyHint,
  formatExerciseQuestionParts,
  highlightFocusWordsInSentence,
  isKnownSynonym,
  splitTranslationEmphasis,
} from "../../utils/flowText";
import {
  buildFlowSession,
  adaptFlowItem,
  createRetryItem,
  extractPrimaryStage2,
  type FlowItem,
  type FlowZone,
  type FlowAdaptContext,
} from "../../utils/flowEngine";
import type { DictionaryWord, Exercise } from "../../utils/types";
import HintableText from "./HintableText.vue";
import CharacterAvatar, { type CharacterMood } from "../common/CharacterAvatar.vue";
import {
  getCharacterName,
  pickExerciseCharacter,
  pickSummaryMascot,
} from "../../utils/characters";

const props = defineProps<{
  lessonId: number;
  lessonWordIds: number[];
  lessonExercises: Exercise[];
  lessonKeyPoints?: string[];
  hasNextLesson: boolean;
}>();

export interface CheatSheetContext {
  currentWordIds: number[];
  sessionWordIds: number[];
  isExerciseStep: boolean;
}

const emit = defineEmits<{
  (e: "open-cheatsheet", ctx: CheatSheetContext): void;
  (e: "open-theory"): void;
  (e: "next-lesson"): void;
  (e: "session-finished"): void;
}>();

const progressStore = useProgressStore();
const langStore = useLanguageStore();
const { vocabulary } = useVocabulary();
const { speak, speakSlow, isSpeaking, speakingText, speakingMode } = useSpeech();
const { isSoundEnabled } = useSound();

function isNormalAudioActive(text?: string): boolean {
  return Boolean(
    text && isSpeaking.value && speakingMode.value === "normal" && speakingText.value === text,
  );
}

function isSlowAudioActive(text?: string): boolean {
  return Boolean(
    text && isSpeaking.value && speakingMode.value === "slow" && speakingText.value === text,
  );
}

const queue = ref<FlowItem[]>([]);
const currentIndex = ref(0);
const answered = ref(false);
const isCorrect = ref(false);
const isTypoAccepted = ref(false);
const selectedOption = ref("");
const typedAnswer = ref("");
const clozeAnswers = ref<string[]>([]);
const clozeResults = ref<Array<{ isCorrect: boolean; isTypoAccepted: boolean }>>([]);
const builtTokenIndices = ref<number[]>([]);
const yellowUsedOnStep = ref(false);
const textYellowParts = ref<CharHighlightPart[] | null>(null);
const yellowSynonymHint = ref<{ typed: string; note?: string } | null>(null);
const clozeYellowParts = ref<Array<CharHighlightPart[] | null>>([]);
const clozeYellowStates = ref<Array<"green" | "yellow" | "none">>([]);
const buildYellowPositions = ref<number[]>([]);
const buildYellowKind = ref<BuildNearMissKind | null>(null);
const showHint = ref(false);
const sessionDone = ref(false);

const correctCount = ref(0);
const totalAttempts = ref(0);
const recentOutcomes = ref<boolean[]>([]);
const cleanStreak = ref(0);
const flowZone = ref<FlowZone>("balanced");
const touchedWordIds = ref<number[]>([]);
const justMasteredIds = ref<number[]>([]);
const retryCounts = new Map<string, number>();
const ruleShownCounts = new Map<string, number>();
const activeGrammarTip = ref<string | null>(null);

const HINT_ONBOARDING_KEY = "flow_word_hint_onboarding_v1";
const MORPH_SEEN_KEY = "flow_morph_seen_v1";
const hintOnboardingSeen = ref(
  typeof window !== "undefined" && window.localStorage.getItem(HINT_ONBOARDING_KEY) === "1",
);

function loadMorphSeenCounts(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(MORPH_SEEN_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function saveMorphSeenCounts(map: Record<string, number>) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MORPH_SEEN_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

const morphSeenCounts = loadMorphSeenCounts();
const vocabRootSet = computed(
  () =>
    new Set(
      vocabulary.value.map((w) => w.word.split(/[/,(]/)[0].trim().toLowerCase()),
    ),
);

function getWordLevel(wordId: number): number {
  return progressStore.getWordMemoryLevel(wordId);
}

function dismissHintOnboarding() {
  if (hintOnboardingSeen.value) return;
  hintOnboardingSeen.value = true;
  try {
    window.localStorage.setItem(HINT_ONBOARDING_KEY, "1");
  } catch {
    // ignore storage errors
  }
}

function onWordHintOpened(payload: { wordId: number; isTarget: boolean }) {
  dismissHintOnboarding();
  if (payload.isTarget && progressStore.getWordMemoryLevel(payload.wordId) >= 1) {
    // Peeking on an already-seen target word pauses streak escalation; brand-new (lvl 0) peeks are free!
    showHint.value = true;
  }
}

const stepHasHintableWords = computed(() => {
  const item = currentItem.value;
  if (!item || answered.value) return false;
  if (item.kind === "word_recognize" && item.word) {
    const lvl = progressStore.getWordMemoryLevel(item.word.id);
    return lvl === 0 || (lvl <= 2 && flowZone.value !== "challenge");
  }
  if (item.kind === "word_cloze" && item.cloze) {
    return true;
  }
  if (item.kind === "lesson_exercise" && item.exerciseMode === "choice") {
    return true;
  }
  return false;
});

const showHintOnboarding = computed(
  () => !hintOnboardingSeen.value && stepHasHintableWords.value,
);

const playerRootRef = ref<HTMLElement | null>(null);
const inputRef = ref<HTMLInputElement | null>(null);
const clozeInputRefs = ref<(HTMLInputElement | null)[]>([]);
let focusFallbackTimer: ReturnType<typeof setTimeout> | null = null;

function clearFocusTimer() {
  if (focusFallbackTimer !== null) {
    clearTimeout(focusFallbackTimer);
    focusFallbackTimer = null;
  }
}

function focusActiveInput(blankIdx = 0) {
  clearFocusTimer();
  if (answered.value || sessionDone.value) return;

  const applyFocus = () => {
    if (answered.value || sessionDone.value) return;
    let el: HTMLInputElement | null = null;
    if (isClozeItem.value) {
      el =
        clozeInputRefs.value[blankIdx] ||
        clozeInputRefs.value.find((x): x is HTMLInputElement => Boolean(x && !x.disabled)) ||
        playerRootRef.value?.querySelector<HTMLInputElement>(
          ".cloze-inline-input:not(:disabled)",
        ) ||
        null;
    } else if (isTextInputItem.value) {
      el =
        inputRef.value ||
        playerRootRef.value?.querySelector<HTMLInputElement>(
          ".flow-text-input:not(:disabled)",
        ) ||
        null;
    }
    if (el && !el.disabled && document.activeElement !== el) {
      el.focus({ preventScroll: true });
    }
  };

  applyFocus();
  requestAnimationFrame(() => {
    applyFocus();
  });
  focusFallbackTimer = setTimeout(() => {
    focusFallbackTimer = null;
    applyFocus();
  }, 60);
}

function revealHint() {
  showHint.value = true;
  if (isClozeItem.value || isTextInputItem.value) {
    nextTick(() => focusActiveInput(0));
  }
}

function setClozeInputRef(el: unknown, idx: number) {
  clozeInputRefs.value[idx] = el instanceof HTMLInputElement ? el : null;
}

const currentItem = computed<FlowItem | null>(() => {
  if (sessionDone.value || currentIndex.value >= queue.value.length) return null;
  return queue.value[currentIndex.value] || null;
});

const progressPct = computed(() => {
  if (queue.value.length === 0) return 0;
  if (sessionDone.value) return 100;
  return Math.round((currentIndex.value / queue.value.length) * 100);
});

const accuracyPct = computed(() => {
  if (totalAttempts.value === 0) return 100;
  return Math.round((correctCount.value / totalAttempts.value) * 100);
});

const lessonMemorySummary = computed(() =>
  progressStore.getMemorySummary(
    props.lessonWordIds.length > 0 ? props.lessonWordIds : undefined,
  ),
);

const globalMemorySummary = computed(() => progressStore.getMemorySummary());

const touchedWordsList = computed(() => {
  const byId = new Map(vocabulary.value.map((w) => [w.id, w]));
  return touchedWordIds.value
    .map((id) => byId.get(id))
    .filter((w): w is DictionaryWord => Boolean(w));
});

const isIntroItem = computed(() => {
  const item = currentItem.value;
  return Boolean(item && item.kind === "word_intro" && item.word);
});

const isClozeItem = computed(() => {
  const item = currentItem.value;
  return Boolean(item && item.kind === "word_cloze" && item.cloze);
});

const allClozeFilled = computed(() => {
  const item = currentItem.value;
  if (!item?.cloze) return false;
  return (
    clozeAnswers.value.length === item.cloze.blankCount &&
    clozeAnswers.value.every((a) => a.trim().length > 0)
  );
});

const isBuildItem = computed(() => {
  const item = currentItem.value;
  return Boolean(
    item &&
      item.kind === "lesson_exercise" &&
      item.exerciseMode === "build" &&
      item.buildTokens &&
      item.buildTokens.length > 0,
  );
});

const builtSentenceText = computed(() => {
  const tokens = currentItem.value?.buildTokens || [];
  return builtTokenIndices.value
    .map((idx) => tokens[idx] || "")
    .filter(Boolean)
    .join(" ");
});

const isTextInputItem = computed(() => {
  const item = currentItem.value;
  if (!item) return false;
  if (item.kind === "word_type") return true;
  if (item.kind === "lesson_exercise" && item.exercise) {
    return item.exerciseMode === "type";
  }
  return false;
});

const currentExerciseQuestion = computed(() => {
  const item = currentItem.value;
  if (!item || item.kind !== "lesson_exercise" || !item.exercise) return "";
  if (item.exerciseMode === "build") {
    const q = item.exercise.stage2Question || item.exercise.question;
    return q
      .replace(/^Напишите\b/i, "Соберите")
      .replace(/^Ketik\b|^Tulis\b/i, "Susun");
  }
  if (item.exerciseMode === "type") {
    return item.exercise.stage2Question || item.exercise.question;
  }
  return item.exercise.question;
});

const exerciseQuestionParts = computed(() =>
  formatExerciseQuestionParts(currentExerciseQuestion.value, langStore.targetLang),
);

const exerciseQuestionHasEmphasis = computed(() =>
  exerciseQuestionParts.value.some((p) => p.bold),
);

const firstBoldQuestionPartIdx = computed(() =>
  exerciseQuestionParts.value.findIndex((p) => p.bold),
);

const expectedAnswerText = computed(() => {
  const item = currentItem.value;
  if (!item) return "";
  if (item.kind === "lesson_exercise" && item.exercise) {
    if (item.exerciseMode === "build" || item.exerciseMode === "type") {
      return item.buildTargetSentence || extractPrimaryStage2(item.exercise);
    }
    const ans = item.exercise.correctAnswer;
    return Array.isArray(ans) ? ans[0] : ans;
  }
  return item.correctOption || item.word?.word || "";
});

/** Prefer an example containing the exact word form shown on the card (e.g. "nyanyi", not "menyanyi"). */
const currentExample = computed(() => {
  const w = currentItem.value?.word;
  const list = w?.examples || [];
  if (!w || list.length === 0) return null;
  const forms = w.word
    .split(/[/,]/)
    .map((s) => s.replace(/\([^)]*\)/g, "").trim())
    .filter(Boolean)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (forms.length === 0) return list[0];
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${forms.join("|")})(?![\\p{L}\\p{N}])`, "iu");
  return list.find((ex) => re.test(ex.sentence)) || list[0];
});

const currentFocusTerms = computed<string[]>(() => {
  const item = currentItem.value;
  if (!item) return [];
  if (item.kind === "word_cloze" && item.cloze) {
    const blanks = item.cloze.segments
      .filter((s) => s.type === "blank")
      .map((s) => s.text);
    if (item.word?.word) blanks.push(item.word.word);
    return blanks;
  }
  if (item.kind === "lesson_exercise" && item.exercise) {
    return extractExerciseFocusTerms(item.exercise, langStore.targetLang);
  }
  if (item.word?.word) {
    return [item.word.word];
  }
  return [];
});

const highlightedGrammarTipParts = computed(() => {
  if (!activeGrammarTip.value) return [];
  return highlightFocusWordsInSentence(activeGrammarTip.value, currentFocusTerms.value);
});

const hintText = computed(() => {
  const ans = expectedAnswerText.value.trim();
  if (!ans) return "";
  const words = ans.split(/\s+/);
  return words
    .map((w) => (w.length <= 2 ? w[0] + "…" : w.slice(0, Math.min(2, w.length)) + "…"))
    .join(" ");
});

const isLessonFullyCompleted = computed(() =>
  progressStore.isLessonRequirementsMet(props.lessonId),
);

const stepCharacter = computed(() => {
  const item = currentItem.value;
  if (!item) return langStore.targetLang === "ru" ? "anna" : "siti";
  const contextText =
    item.kind === "word_cloze" && item.cloze
      ? `${item.cloze.fullSentence} ${item.cloze.translation}`
      : item.kind === "lesson_exercise" && item.exercise
        ? `${item.exercise.question} ${item.exercise.stage2Question || ""} ${expectedAnswerText.value}`
        : item.word
          ? `${item.word.word} ${item.word.translation}`
          : "";
  return pickExerciseCharacter(contextText, item.uid, langStore.targetLang);
});

const stepCharacterName = computed(() =>
  getCharacterName(stepCharacter.value, langStore.interfaceLang),
);

const stepCharacterMood = computed<CharacterMood>(() => {
  if (answered.value) {
    return isCorrect.value ? "happy" : "thinking";
  }
  const hasYellow =
    Boolean(yellowSynonymHint.value) ||
    Boolean(textYellowParts.value) ||
    Boolean(buildYellowKind.value) ||
    clozeYellowParts.value.some((p) => p && p.length > 0);
  return hasYellow ? "thinking" : "neutral";
});

const isStepCharacterSpeaking = computed(() => {
  const item = currentItem.value;
  if (!item || !isSpeaking.value) return false;
  if (item.kind === "word_listen" && item.word) {
    return speakingText.value === item.word.word;
  }
  if (item.kind === "word_cloze" && item.cloze) {
    return speakingText.value === item.cloze.fullSentence;
  }
  if (item.kind === "lesson_exercise") {
    return speakingText.value === expectedAnswerText.value;
  }
  return false;
});

const summaryMascot = computed(() =>
  pickSummaryMascot(langStore.targetLang, accuracyPct.value),
);

const summaryMascotName = computed(() =>
  getCharacterName(summaryMascot.value, langStore.interfaceLang),
);

const shouldAdvanceToNextLesson = computed(() => {
  if (!props.hasNextLesson) return false;
  return isLessonFullyCompleted.value;
});

function scrollToCardTop() {
  nextTick(() => {
    const el = playerRootRef.value;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // Bring card cleanly into viewport whenever top is scrolled past or bottom is clipped
    if (rect.top < 10 || rect.bottom > window.innerHeight - 10) {
      const targetY = Math.max(0, window.scrollY + rect.top - 12);
      window.dispatchEvent(
        new CustomEvent("app:programmatic-scroll", {
          detail: { hideHeader: targetY > 40 },
        }),
      );
      window.scrollTo({ top: targetY, behavior: "smooth" });
    }
  });
}

function continueFlow() {
  if (shouldAdvanceToNextLesson.value) {
    emit("next-lesson");
  } else {
    startNewSession();
    scrollToCardTop();
  }
}

function consumeMorphHint(wordText: string, category?: string, maxRepeats = 3): string | null {
  const hint = findMorphologyHint(
    wordText,
    category,
    langStore.targetLang,
    vocabRootSet.value,
  );
  if (!hint) return null;
  const seen = morphSeenCounts[hint.ruleId] || 0;
  if (seen >= maxRepeats) return null;
  morphSeenCounts[hint.ruleId] = seen + 1;
  saveMorphSeenCounts(morphSeenCounts);
  return hint.text;
}

function resolveGrammarTipForItem(item: FlowItem, maxRepeats = 3): string | null {
  const keyPoints = props.lessonKeyPoints || [];
  if (item.kind === "lesson_exercise" && item.exercise?.explanation) {
    return cleanFlowTranslation(item.exercise.explanation);
  }

  // 1. Check word-building morphology hint (ber-, me-, -an, -kan, -nya, reduplication, etc.)
  if (item.word && progressStore.getWordMemoryLevel(item.word.id) < 4) {
    const morph = consumeMorphHint(item.word.word, item.word.category, maxRepeats);
    if (morph) return morph;
  }

  // 2. Check lesson-specific grammar rules (keyPoints) strictly against the active focus word
  if (keyPoints.length > 0 && item.word) {
    if (progressStore.getWordMemoryLevel(item.word.id) >= 4) return null;

    const rule = findMatchingGrammarRule([item.word.word], keyPoints);
    if (rule) {
      const seenCount = ruleShownCounts.get(rule) || 0;
      if (seenCount < maxRepeats) {
        ruleShownCounts.set(rule, seenCount + 1);
        return rule;
      }
    }
  }

  // 3. Fallback: scan sentence tokens in cloze for an unseen morphology pattern (e.g. -nya, me-, ber-)
  if (item.cloze?.fullSentence) {
    const tokens = item.cloze.fullSentence
      .split(/\s+/)
      .map((t) => t.replace(/^[.,!?;:«»"()]+|[.,!?;:«»"()]+$/g, ""));
    for (const tok of tokens) {
      const morph = consumeMorphHint(tok, undefined, maxRepeats);
      if (morph) return morph;
    }
  }

  return null;
}

function clearYellowVisuals() {
  textYellowParts.value = null;
  yellowSynonymHint.value = null;
  clozeYellowParts.value = [];
  clozeYellowStates.value = [];
  buildYellowPositions.value = [];
  buildYellowKind.value = null;
}

function prepareStepInputs() {
  const item = currentItem.value;
  clozeInputRefs.value = [];
  builtTokenIndices.value = [];
  yellowUsedOnStep.value = false;
  clearYellowVisuals();
  activeGrammarTip.value =
    item && item.kind === "word_intro" ? resolveGrammarTipForItem(item) : null;
  if (item?.kind === "word_cloze" && item.cloze) {
    clozeAnswers.value = Array.from({ length: item.cloze.blankCount }, () => "");
    clozeResults.value = [];
  } else {
    clozeAnswers.value = [];
    clozeResults.value = [];
  }
}

function startNewSession() {
  retryCounts.clear();
  const lp = progressStore.lessonProgress(props.lessonId);
  const items = buildFlowSession({
    lessonId: props.lessonId,
    lessonWordIds: props.lessonWordIds,
    allVocabulary: vocabulary.value,
    lessonExercises: props.lessonExercises,
    dueWordIds: progressStore.dueWordIds,
    completedExerciseIds: lp?.completedExercises || [],
    getMemoryLevel: (id) => progressStore.getWordMemoryLevel(id),
  });

  queue.value = items;
  currentIndex.value = 0;
  answered.value = false;
  isCorrect.value = false;
  isTypoAccepted.value = false;
  selectedOption.value = "";
  typedAnswer.value = "";
  showHint.value = false;
  sessionDone.value = items.length === 0;
  correctCount.value = 0;
  totalAttempts.value = 0;
  recentOutcomes.value = [];
  cleanStreak.value = 0;
  flowZone.value = "balanced";
  touchedWordIds.value = [];
  justMasteredIds.value = [];

  prepareStepInputs();
  nextTick(onStepShown);
}

function onStepShown() {
  const item = currentItem.value;
  if (!item) return;
  // Avoid Chrome deprecation warning when speechSynthesis.speak() runs before first user gesture
  const hasUserActivation =
    typeof navigator === "undefined" ||
    !("userActivation" in navigator) ||
    navigator.userActivation.hasBeenActive;
  if (isSoundEnabled.value && hasUserActivation) {
    if (
      (item.kind === "word_intro" ||
        item.kind === "word_listen" ||
        item.kind === "word_recognize") &&
      item.word
    ) {
      speak(item.word.word);
    }
  }
  if (isClozeItem.value || isTextInputItem.value) {
    focusActiveInput(0);
  }
}

watch(
  () => [props.lessonId, langStore.targetLang],
  () => {
    ruleShownCounts.clear();
    startNewSession();
  },
  { immediate: true },
);

function recordTouchedWord(wordId: number) {
  if (!touchedWordIds.value.includes(wordId)) {
    touchedWordIds.value.push(wordId);
  }
}

function getAdaptContext(): FlowAdaptContext {
  return {
    allVocabulary: vocabulary.value,
    lessonWordIds: props.lessonWordIds,
    getMemoryLevel: (id) => progressStore.getWordMemoryLevel(id),
  };
}

function nudgeUpcomingQueue(direction: "up" | "down", maxEdits = 1) {
  const ctx = getAdaptContext();
  let edited = 0;
  const maxScan = Math.min(queue.value.length - 1, currentIndex.value + 4);
  for (let i = currentIndex.value + 1; i <= maxScan; i++) {
    const candidate = queue.value[i];
    if (!candidate || candidate.source === "retry" || candidate.adapted === direction) {
      continue;
    }
    const adapted = adaptFlowItem(candidate, direction, ctx);
    if (adapted) {
      queue.value[i] = adapted;
      edited += 1;
      if (edited >= maxEdits) break;
    }
  }
}

function finishAnswer(
  correct: boolean,
  typoAccepted = false,
  perWordResults?: Array<{ wordId: number; correct: boolean }>,
) {
  const item = currentItem.value;
  if (!item || answered.value) return;

  answered.value = true;
  isCorrect.value = correct;
  isTypoAccepted.value = typoAccepted;
  totalAttempts.value += 1;
  if (correct) correctCount.value += 1;
  activeGrammarTip.value = resolveGrammarTipForItem(item);

  // Live Flow Channel regulation (target ~80-85% sweet spot between boredom & frustration)
  recentOutcomes.value.push(correct);
  if (recentOutcomes.value.length > 4) {
    recentOutcomes.value.shift();
  }
  if (correct && !showHint.value && !yellowUsedOnStep.value) {
    cleanStreak.value += 1;
  } else {
    cleanStreak.value = 0;
  }

  // Update 3-phase memory / exercise progress
  if (perWordResults && perWordResults.length > 0) {
    for (const entry of perWordResults) {
      recordTouchedWord(entry.wordId);
      const res = progressStore.recordFlowWordAnswer(entry.wordId, entry.correct);
      if (res.justMastered && !justMasteredIds.value.includes(entry.wordId)) {
        justMasteredIds.value.push(entry.wordId);
      }
    }
    if (isSoundEnabled.value && item.cloze) {
      speak(item.cloze.fullSentence);
    }
  } else if (item.word) {
    recordTouchedWord(item.word.id);
    const res = progressStore.recordFlowWordAnswer(item.word.id, correct);
    if (res.justMastered && !justMasteredIds.value.includes(item.word.id)) {
      justMasteredIds.value.push(item.word.id);
    }
    if (isSoundEnabled.value && (item.kind === "word_recall" || item.kind === "word_type")) {
      speak(item.word.word);
    }
  } else if (item.exercise) {
    if (correct) {
      progressStore.completeExercise(props.lessonId, item.exercise.id, item.exercise.points || 10);
      progressStore.resolveExerciseMistake(item.exercise.id);
    } else {
      progressStore.recordExerciseMistake(item.exercise.id);
    }
    if (
      isSoundEnabled.value &&
      (item.exerciseMode === "build" || item.exerciseMode === "type") &&
      expectedAnswerText.value
    ) {
      speak(expectedAnswerText.value);
    }
  }

  // Adjust upcoming difficulty live so the learner stays in the Flow Channel
  const recentMisses = recentOutcomes.value.filter((ok) => !ok).length;
  if (correct) {
    if (flowZone.value === "support" && cleanStreak.value >= 2) {
      flowZone.value = "balanced";
    } else if (cleanStreak.value >= 3 && recentMisses === 0) {
      flowZone.value = "challenge";
      if (cleanStreak.value === 3 || cleanStreak.value % 2 === 1) {
        nudgeUpcomingQueue("up", 1);
      }
    }
  } else {
    if (recentMisses >= 2) {
      flowZone.value = "support";
      nudgeUpcomingQueue("down", 2);
    } else if (flowZone.value === "challenge") {
      flowZone.value = "balanced";
    }
  }

  // Smart scaffolded retry (Karpicke reinsertion): soften by 1 notch if user hit a wall
  if (!correct) {
    const baseKey = item.word ? `w_${item.word.id}` : `e_${item.exercise?.id}`;
    const prevRetries = retryCounts.get(baseKey) || 0;
    if (prevRetries < 2) {
      retryCounts.set(baseKey, prevRetries + 1);
      const missedWordId = perWordResults?.find((r) => !r.correct)?.wordId;
      const retryItem = createRetryItem(item, getAdaptContext(), prevRetries + 1, missedWordId);
      const insertAt = Math.min(queue.value.length, currentIndex.value + 3);
      queue.value.splice(insertAt, 0, retryItem);
    }
  }
}

function chooseOption(option: string) {
  if (answered.value || !currentItem.value) return;
  selectedOption.value = option;
  const expected = expectedAnswerText.value;
  const ok = option.trim().toLowerCase() === expected.trim().toLowerCase();
  finishAnswer(ok, false);
}

function addBuildToken(tokenIdx: number) {
  if (answered.value || builtTokenIndices.value.includes(tokenIdx)) return;
  buildYellowPositions.value = [];
  buildYellowKind.value = null;
  builtTokenIndices.value.push(tokenIdx);
}

function removeBuildToken(pos: number) {
  if (answered.value) return;
  buildYellowPositions.value = [];
  buildYellowKind.value = null;
  builtTokenIndices.value.splice(pos, 1);
}

function submitBuild() {
  const item = currentItem.value;
  if (answered.value || !item?.exercise || builtTokenIndices.value.length === 0) return;
  const rawExpected = item.exercise.stage2Answer || expectedAnswerText.value;
  const tokens = item.buildTokens || [];
  const selectedWords = builtTokenIndices.value.map((idx) => tokens[idx] || "");
  const res = evaluateTrafficLightBuild(selectedWords, rawExpected);

  if (res.status === "green") {
    clearYellowVisuals();
    finishAnswer(true, false);
    return;
  }
  if (res.status === "yellow" && !yellowUsedOnStep.value) {
    yellowUsedOnStep.value = true;
    buildYellowPositions.value = res.yellowPositions;
    buildYellowKind.value = res.nearMissKind || "wrong_token";
    return;
  }
  clearYellowVisuals();
  finishAnswer(false, false);
}

function submitText() {
  if (answered.value || !currentItem.value || !typedAnswer.value.trim()) return;
  const item = currentItem.value;
  const rawExpected =
    item.kind === "lesson_exercise" && item.exercise
      ? item.exercise.stage2Answer || item.exercise.correctAnswer
      : expectedAnswerText.value;
  const expectedStr = Array.isArray(rawExpected)
    ? rawExpected.join(" | ")
    : rawExpected;

  const res = evaluateTrafficLightText(typedAnswer.value, expectedStr);
  if (res.status === "green") {
    clearYellowVisuals();
    finishAnswer(true, false);
    return;
  }
  const expectedCandidates = expectedStr
    .split(/[|/;]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!yellowUsedOnStep.value && isKnownSynonym(typedAnswer.value, expectedCandidates)) {
    yellowUsedOnStep.value = true;
    yellowSynonymHint.value = { typed: typedAnswer.value.trim() };
    nextTick(() => focusActiveInput(0));
    return;
  }
  if (res.status === "yellow" && !yellowUsedOnStep.value) {
    yellowUsedOnStep.value = true;
    textYellowParts.value = res.parts || null;
    nextTick(() => focusActiveInput(0));
    return;
  }
  clearYellowVisuals();
  finishAnswer(false, false);
}

function submitCloze() {
  const item = currentItem.value;
  if (answered.value || !item?.cloze || !allClozeFilled.value) return;

  const blanks = item.cloze.segments.filter((s) => s.type === "blank");
  const evals = blanks.map((seg, idx) => {
    const userVal = clozeAnswers.value[idx] || "";
    const acceptedList =
      seg.acceptedAnswers && seg.acceptedAnswers.length > 0 ? seg.acceptedAnswers : [seg.text];
    const expectedStr = acceptedList.join(" | ");
    const res = evaluateTrafficLightText(userVal, expectedStr);
    const synonymMatch = res.status === "red" && isKnownSynonym(userVal, acceptedList);
    return {
      seg,
      userVal,
      res,
      synonymMatch,
    };
  });

  const allGreen = evals.every((e) => e.res.status === "green");
  if (allGreen) {
    const perWordResults = evals
      .filter((e) => typeof e.seg.wordId === "number")
      .map((e) => ({ wordId: e.seg.wordId as number, correct: true }));
    clozeResults.value = evals.map(() => ({ isCorrect: true, isTypoAccepted: false }));
    clearYellowVisuals();
    finishAnswer(true, false, perWordResults);
    return;
  }

  const canOfferYellow =
    !yellowUsedOnStep.value &&
    evals.every((e) => e.res.status === "green" || e.res.status === "yellow" || e.synonymMatch) &&
    evals.some((e) => e.res.status === "yellow" || e.synonymMatch);

  if (canOfferYellow) {
    yellowUsedOnStep.value = true;
    clozeYellowStates.value = evals.map((e) =>
      e.res.status === "green" ? "green" : "yellow",
    );
    clozeYellowParts.value = evals.map((e) => e.res.parts || null);
    const synEntry = evals.find((e) => e.synonymMatch);
    yellowSynonymHint.value = synEntry
      ? {
          typed: synEntry.userVal.trim(),
          note: synEntry.seg.registerNote || item.cloze.registerHint,
        }
      : null;
    const firstYellowIdx = evals.findIndex(
      (e) => e.res.status === "yellow" || e.synonymMatch,
    );
    if (firstYellowIdx >= 0) {
      nextTick(() => focusActiveInput(firstYellowIdx));
    }
    return;
  }

  const results = evals.map((e) => ({
    isCorrect: e.res.status === "green",
    isTypoAccepted: false,
  }));
  const perWordResults = evals
    .filter((e) => typeof e.seg.wordId === "number")
    .map((e) => ({
      wordId: e.seg.wordId as number,
      correct: e.res.status === "green",
    }));
  clozeResults.value = results;
  clearYellowVisuals();
  finishAnswer(false, false, perWordResults);
}

function skipAsDontKnow() {
  const item = currentItem.value;
  if (answered.value || !item) return;
  if (item.kind === "word_cloze" && item.cloze) {
    clozeResults.value = Array.from({ length: item.cloze.blankCount }, () => ({
      isCorrect: false,
      isTypoAccepted: false,
    }));
    const perWordResults = item.cloze.blankWordIds.map((wordId) => ({
      wordId,
      correct: false,
    }));
    finishAnswer(false, false, perWordResults);
    return;
  }
  finishAnswer(false, false);
}

function continueFromIntro() {
  const item = currentItem.value;
  if (!item || item.kind !== "word_intro") return;
  if (item.word) {
    recordTouchedWord(item.word.id);
  }
  answered.value = false;
  isCorrect.value = false;
  isTypoAccepted.value = false;
  selectedOption.value = "";
  typedAnswer.value = "";
  showHint.value = false;

  if (currentIndex.value < queue.value.length - 1) {
    currentIndex.value += 1;
    prepareStepInputs();
    nextTick(onStepShown);
    scrollToCardTop();
  } else {
    sessionDone.value = true;
    if (isLessonFullyCompleted.value) {
      progressStore.completeLesson(props.lessonId, Math.max(20, accuracyPct.value));
    }
    emit("session-finished");
    scrollToCardTop();
  }
}

function nextStep() {
  if (!answered.value) return;
  answered.value = false;
  isCorrect.value = false;
  isTypoAccepted.value = false;
  selectedOption.value = "";
  typedAnswer.value = "";
  showHint.value = false;

  if (currentIndex.value < queue.value.length - 1) {
    currentIndex.value += 1;
    prepareStepInputs();
    nextTick(onStepShown);
    scrollToCardTop();
  } else {
    sessionDone.value = true;
    if (isLessonFullyCompleted.value) {
      progressStore.completeLesson(props.lessonId, Math.max(20, accuracyPct.value));
    }
    emit("session-finished");
    scrollToCardTop();
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (sessionDone.value) {
    if (e.key === "Enter") {
      e.preventDefault();
      continueFlow();
    }
    return;
  }
  if (!currentItem.value) return;
  if (isIntroItem.value && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    continueFromIntro();
    return;
  }
  if (e.key === "Enter") {
    if (answered.value) {
      e.preventDefault();
      nextStep();
    } else if (isClozeItem.value) {
      e.preventDefault();
      const activeIdx = clozeInputRefs.value.findIndex((el) => el === document.activeElement);
      if (
        activeIdx >= 0 &&
        activeIdx < clozeAnswers.value.length - 1 &&
        !clozeAnswers.value[activeIdx + 1]?.trim()
      ) {
        clozeInputRefs.value[activeIdx + 1]?.focus();
      } else if (allClozeFilled.value) {
        submitCloze();
      } else {
        const firstEmpty = clozeAnswers.value.findIndex((a) => !a.trim());
        if (firstEmpty >= 0) clozeInputRefs.value[firstEmpty]?.focus();
      }
    } else if (isBuildItem.value && builtTokenIndices.value.length > 0) {
      e.preventDefault();
      submitBuild();
    } else if (isTextInputItem.value && typedAnswer.value.trim()) {
      e.preventDefault();
      submitText();
    }
    return;
  }

  if (
    e.key === "Backspace" &&
    !answered.value &&
    isBuildItem.value &&
    builtTokenIndices.value.length > 0
  ) {
    e.preventDefault();
    removeBuildToken(builtTokenIndices.value.length - 1);
    return;
  }

  if (!answered.value && isBuildItem.value && /^[1-9]$/.test(e.key)) {
    const idx = Number(e.key) - 1;
    const tokens = currentItem.value.buildTokens || [];
    if (idx < tokens.length && !builtTokenIndices.value.includes(idx)) {
      e.preventDefault();
      addBuildToken(idx);
    }
    return;
  }

  if (
    !answered.value &&
    !isIntroItem.value &&
    !isTextInputItem.value &&
    !isClozeItem.value &&
    !isBuildItem.value &&
    ["1", "2", "3", "4"].includes(e.key)
  ) {
    const opts =
      currentItem.value.kind === "lesson_exercise"
        ? currentItem.value.exercise?.options
        : currentItem.value.options;
    const idx = Number(e.key) - 1;
    if (opts && opts[idx]) {
      e.preventDefault();
      chooseOption(opts[idx]);
    }
  }
}

onMounted(() => {
  window.addEventListener("keydown", onKeyDown);
});

onUnmounted(() => {
  clearFocusTimer();
  window.removeEventListener("keydown", onKeyDown);
});

function stageLabelKey(wordId: number): string {
  const stage = progressStore.getWordMemoryStage(wordId);
  if (stage === "long") return "flow.stage.long";
  if (stage === "medium") return "flow.stage.medium";
  if (stage === "short") return "flow.stage.short";
  return "flow.stage.new";
}

function openCheatSheetWithContext() {
  const item = currentItem.value;
  const currentWordIds: number[] = [];
  if (item?.kind === "word_cloze" && item.cloze) {
    for (const id of item.cloze.blankWordIds) {
      if (!currentWordIds.includes(id)) currentWordIds.push(id);
    }
  } else if (item?.word) {
    currentWordIds.push(item.word.id);
  }

  const sessionWordIds: number[] = [];
  for (const q of queue.value) {
    if (q.kind === "word_cloze" && q.cloze) {
      for (const id of q.cloze.blankWordIds) {
        if (!sessionWordIds.includes(id)) sessionWordIds.push(id);
      }
    } else if (q.word && !sessionWordIds.includes(q.word.id)) {
      sessionWordIds.push(q.word.id);
    }
  }

  emit("open-cheatsheet", {
    currentWordIds,
    sessionWordIds,
    isExerciseStep: item?.kind === "lesson_exercise",
  });
}

defineExpose({
  restart: startNewSession,
});
</script>

<template>
  <div ref="playerRootRef" class="flow-player">
    <!-- Active Flow Session -->
    <div v-if="!sessionDone && currentItem" class="flow-card content-card fade-in">
      <!-- Top Progress & Cheat-Sheet Bar -->
      <div class="flow-topbar">
        <div class="flow-progress-wrap">
          <div class="flow-progress-track">
            <div class="flow-progress-fill" :style="{ width: progressPct + '%' }"></div>
          </div>
          <span class="flow-counter">{{ currentIndex + 1 }} / {{ queue.length }}</span>
        </div>

        <button
          class="cheatsheet-btn"
          type="button"
          @click="openCheatSheetWithContext"
        >
          <i class="pi pi-lightbulb"></i>
          <span>{{ $t('flow.cheatSheet') }}</span>
        </button>
      </div>

      <!-- Source / Live Flow Pace / Memory Phase Badge -->
      <div class="flow-badge-row">
        <div class="flow-badge-left">
          <span class="flow-source-pill" :class="currentItem.source">
            {{ $t('flow.source.' + currentItem.source) }}
          </span>
          <span
            v-if="flowZone !== 'balanced'"
            class="flow-zone-pill"
            :class="flowZone"
          >
            {{ $t('flow.zone.' + flowZone) }}
          </span>
        </div>
        <span v-if="currentItem.word" class="flow-memory-dots" :title="$t(stageLabelKey(currentItem.word.id))">
          <span
            v-for="n in 5"
            :key="n"
            class="mem-dot"
            :class="{ filled: n <= progressStore.getWordMemoryLevel(currentItem.word.id) }"
          ></span>
        </span>
      </div>

      <!-- Prompt Area -->
      <div class="flow-prompt-area">
        <!-- 0. Word Intro (2-second meet card for brand-new word, no blind quiz) -->
        <template v-if="currentItem.kind === 'word_intro' && currentItem.word">
          <p class="flow-instruction">{{ $t('flow.prompt.intro') }}</p>
          <div class="flow-target-word-row">
            <h2 class="flow-big-word">{{ currentItem.word.word }}</h2>
            <button
              class="audio-circle-btn"
              :class="{ 'is-speaking': isNormalAudioActive(currentItem.word.word) }"
              type="button"
              @click="speak(currentItem.word.word)"
              :title="$t('listening.playNormal')"
              :aria-label="$t('listening.playNormal')"
            >
              🔊
            </button>
            <button
              class="audio-circle-btn slow"
              :class="{ 'is-speaking': isSlowAudioActive(currentItem.word.word) }"
              type="button"
              @click="speakSlow(currentItem.word.word)"
              :title="$t('sound.slow')"
              :aria-label="$t('sound.slow')"
            >
              <span class="turtle-circle-glyph">🐢</span>
            </button>
          </div>
          <div v-if="currentItem.word.pronunciation" class="flow-phonetic">
            {{ currentItem.word.pronunciation }}
          </div>

          <div class="intro-translation-card">
            <strong class="tr-primary">{{ splitTranslationEmphasis(currentItem.word.translation).primary }}</strong><span
              v-if="splitTranslationEmphasis(currentItem.word.translation).secondary"
              class="tr-secondary"
            >{{ splitTranslationEmphasis(currentItem.word.translation).secondary }}</span>
          </div>

          <div v-if="currentExample" class="intro-example-box">
            <div class="intro-ex-top">
              <span class="intro-ex-sentence">
                <template
                  v-for="(part, pIdx) in highlightFocusWordsInSentence(
                    currentExample.sentence,
                    [currentItem.word.word],
                  )"
                  :key="pIdx"
                >
                  <strong v-if="part.bold" class="ex-focus-word">{{ part.text }}</strong>
                  <span v-else>{{ part.text }}</span>
                </template>
              </span>
              <button
                class="audio-btn-inline"
                :class="{ 'is-speaking': isNormalAudioActive(currentExample.sentence) }"
                type="button"
                :aria-label="$t('listening.playNormal')"
                @click="speak(currentExample.sentence)"
              >
                🔊
              </button>
            </div>
            <div class="intro-ex-translation">
              {{ cleanFlowTranslation(currentExample.translation) }}
            </div>
          </div>

          <div v-if="activeGrammarTip" class="inline-rule-note">
            <i class="pi pi-lightbulb"></i>
            <span class="rule-note-text">
              <template v-for="(part, pIdx) in highlightedGrammarTipParts" :key="pIdx">
                <strong v-if="part.bold" class="ex-focus-word">{{ part.text }}</strong>
                <span v-else>{{ part.text }}</span>
              </template>
            </span>
          </div>
        </template>

        <!-- 1. Word Recognize (target -> native) -->
        <template v-else-if="currentItem.kind === 'word_recognize' && currentItem.word">
          <p class="flow-instruction">{{ $t('flow.prompt.recognize') }}</p>
          <div class="flow-target-word-row">
            <h2 class="flow-big-word">
              <HintableText
                :text="currentItem.word.word"
                :target-word="currentItem.word"
                :vocabulary="vocabulary"
                :target-lang="langStore.targetLang"
                :get-memory-level="getWordLevel"
                :flow-zone="flowZone"
                mode="target-word"
                :disabled="answered"
                :pulse-first="showHintOnboarding"
                @hint-opened="onWordHintOpened"
              />
            </h2>
            <button
              class="audio-circle-btn"
              :class="{ 'is-speaking': isNormalAudioActive(currentItem.word.word) }"
              type="button"
              @click="speak(currentItem.word.word)"
              :title="$t('listening.playNormal')"
              :aria-label="$t('listening.playNormal')"
            >
              🔊
            </button>
            <button
              class="audio-circle-btn slow"
              :class="{ 'is-speaking': isSlowAudioActive(currentItem.word.word) }"
              type="button"
              @click="speakSlow(currentItem.word.word)"
              :title="$t('sound.slow')"
              :aria-label="$t('sound.slow')"
            >
              <span class="turtle-circle-glyph">🐢</span>
            </button>
          </div>
          <div v-if="currentItem.word.pronunciation" class="flow-phonetic">
            {{ currentItem.word.pronunciation }}
          </div>
        </template>

        <!-- 2. Word Recall (native -> target) -->
        <template v-else-if="currentItem.kind === 'word_recall' && currentItem.word">
          <p class="flow-instruction">{{ $t('flow.prompt.recall') }}</p>
          <h2 class="flow-big-word">
            <span class="tr-primary">{{ splitTranslationEmphasis(currentItem.word.translation).primary }}</span><span
              v-if="splitTranslationEmphasis(currentItem.word.translation).secondary"
              class="tr-secondary-heading"
            >{{ splitTranslationEmphasis(currentItem.word.translation).secondary }}</span>
          </h2>
        </template>

        <!-- 3. Word Listen (audio -> native) -->
        <template v-else-if="currentItem.kind === 'word_listen' && currentItem.word">
          <p class="flow-instruction">{{ $t('flow.prompt.listen') }}</p>
          <div class="flow-character-scene">
            <CharacterAvatar
              variant="full"
              :character="stepCharacter"
              :mood="stepCharacterMood"
              :speaking="isStepCharacterSpeaking"
              :size="92"
              :label="stepCharacterName"
              class="flow-scene-char"
            />
            <div class="flow-speech-bubble is-listen">
              <div class="flow-listen-controls">
                <button
                  class="listen-primary-btn"
                  :class="{ 'is-speaking': isNormalAudioActive(currentItem.word.word) }"
                  type="button"
                  @click="speak(currentItem.word.word)"
                >
                  <i class="pi pi-volume-up"></i>
                  <span>{{ $t('listening.playNormal') }}</span>
                </button>
                <button
                  class="listen-slow-btn"
                  :class="{ 'is-speaking': isSlowAudioActive(currentItem.word.word) }"
                  type="button"
                  @click="speakSlow(currentItem.word.word)"
                >
                  <span class="turtle-emoji">🐢</span>
                  <span>{{ $t('listening.playSlow') }}</span>
                </button>
              </div>
              <div v-if="answered" class="flow-listen-reveal">
                <strong>{{ currentItem.word.word }}</strong>
                <span v-if="currentItem.word.pronunciation" class="flow-phonetic">
                  {{ currentItem.word.pronunciation }}
                </span>
              </div>
            </div>
          </div>
        </template>

        <!-- 4. Contextual Sentence Cloze (fill 1 or 2 focus/known words inline) -->
        <template v-else-if="currentItem.kind === 'word_cloze' && currentItem.cloze">
          <p class="flow-instruction">
            {{
              currentItem.cloze.blankCount > 1
                ? $t('flow.prompt.clozeMulti')
                : $t('flow.prompt.clozeSingle')
            }}
          </p>
          <div class="flow-character-scene">
            <CharacterAvatar
              variant="full"
              :character="stepCharacter"
              :mood="stepCharacterMood"
              :speaking="isStepCharacterSpeaking"
              :size="92"
              :label="stepCharacterName"
              class="flow-scene-char"
            />
            <div class="flow-speech-bubble">
              <div :key="currentItem.uid" class="cloze-sentence">
                <template v-for="(seg, sIdx) in currentItem.cloze.segments" :key="`${currentItem.uid}_${sIdx}`">
                  <HintableText
                    v-if="seg.type === 'text'"
                    class="cloze-text"
                    :text="seg.text"
                    :vocabulary="vocabulary"
                    :target-lang="langStore.targetLang"
                    :get-memory-level="getWordLevel"
                    :flow-zone="flowZone"
                    mode="context"
                    :exclude-word-ids="currentItem.cloze.blankWordIds"
                    :disabled="answered"
                    :pulse-first="showHintOnboarding && sIdx === 0"
                    @hint-opened="onWordHintOpened"
                  />
                  <span v-else class="cloze-blank-wrap">
                    <input
                      :ref="(el) => setClozeInputRef(el, seg.blankIndex ?? 0)"
                      v-model="clozeAnswers[seg.blankIndex ?? 0]"
                      type="text"
                      class="cloze-inline-input"
                      :class="{
                        correct:
                          (answered && clozeResults[seg.blankIndex ?? 0]?.isCorrect) ||
                          (!answered && clozeYellowStates[seg.blankIndex ?? 0] === 'green'),
                        yellow: !answered && clozeYellowStates[seg.blankIndex ?? 0] === 'yellow',
                        wrong:
                          answered &&
                          clozeResults[seg.blankIndex ?? 0] &&
                          !clozeResults[seg.blankIndex ?? 0].isCorrect,
                      }"
                      :style="{
                        width:
                          answered &&
                          clozeResults[seg.blankIndex ?? 0] &&
                          !clozeResults[seg.blankIndex ?? 0].isCorrect
                            ? `calc(${Math.max((clozeAnswers[seg.blankIndex ?? 0] || '').length, 1)}ch + 1.15rem)`
                            : Math.max(seg.text.length + 2.5, 6.5) + 'ch',
                      }"
                      :disabled="answered"
                      :placeholder="
                        showHint
                          ? seg.text.length <= 2
                            ? seg.text[0] + '…'
                            : seg.text.slice(0, 2) + '…'
                          : '…'
                      "
                      autocomplete="off"
                      autocapitalize="off"
                      spellcheck="false"
                      :autofocus="(seg.blankIndex ?? 0) === 0"
                    />
                    <span
                      v-if="
                        answered &&
                        clozeResults[seg.blankIndex ?? 0] &&
                        !clozeResults[seg.blankIndex ?? 0].isCorrect
                      "
                      class="cloze-correction"
                    >
                      {{ seg.text }}
                    </span>
                  </span>
                </template>
              </div>
              <p class="cloze-translation">
                <span>{{ currentItem.cloze.translation }}</span>
                <span v-if="currentItem.cloze.registerHint" class="cloze-register-note">
                  ({{ currentItem.cloze.registerHint }})
                </span>
              </p>
            </div>
          </div>

          <!-- Yellow Traffic-Light Nudge for valid synonym or single-letter typo in cloze -->
          <div
            v-if="!answered && yellowSynonymHint"
            class="yellow-nudge"
          >
            <span class="yn-dot" aria-hidden="true"></span>
            <span class="yn-label">
              {{
                yellowSynonymHint.note
                  ? $t('flow.yellow.synonymWithNote', {
                      word: yellowSynonymHint.typed,
                      note: yellowSynonymHint.note,
                    })
                  : $t('flow.yellow.synonym', { word: yellowSynonymHint.typed })
              }}
            </span>
          </div>
          <div
            v-else-if="!answered && clozeYellowParts.some((p) => p && p.length > 0)"
            class="yellow-nudge"
          >
            <span class="yn-dot" aria-hidden="true"></span>
            <span class="yn-label">{{ $t('flow.yellow.typo') }}</span>
            <span class="yn-words">
              <span
                v-for="(parts, pIdx) in clozeYellowParts"
                :key="pIdx"
                v-show="parts && parts.length > 0"
                class="yn-word-chip"
              >
                <template v-for="(part, cIdx) in parts || []" :key="cIdx">
                  <mark v-if="part.highlight" class="char-yellow">{{ part.text }}</mark>
                  <span v-else>{{ part.text }}</span>
                </template>
              </span>
            </span>
          </div>
        </template>

        <!-- 5. Word Type (native -> type target fallback) -->
        <template v-else-if="currentItem.kind === 'word_type' && currentItem.word">
          <p class="flow-instruction">{{ $t('flow.prompt.type') }}</p>
          <h2 class="flow-big-word">
            <span class="tr-primary">{{ splitTranslationEmphasis(currentItem.word.translation).primary }}</span><span
              v-if="splitTranslationEmphasis(currentItem.word.translation).secondary"
              class="tr-secondary-heading"
            >{{ splitTranslationEmphasis(currentItem.word.translation).secondary }}</span>
          </h2>
        </template>

        <!-- 6. Lesson Phrase / Grammar Exercise -->
        <template v-else-if="currentItem.kind === 'lesson_exercise' && currentItem.exercise">
          <p class="flow-instruction">
            {{
              isBuildItem
                ? $t('flow.prompt.build')
                : $t('flow.prompt.exercise')
            }}
          </p>
          <div class="flow-character-scene">
            <CharacterAvatar
              variant="full"
              :character="stepCharacter"
              :mood="stepCharacterMood"
              :speaking="isStepCharacterSpeaking"
              :size="92"
              :label="stepCharacterName"
              class="flow-scene-char"
            />
            <div class="flow-speech-bubble">
              <h3
                class="flow-exercise-question"
                :class="{ 'has-emphasis': exerciseQuestionHasEmphasis }"
              >
                <template v-for="(part, pIdx) in exerciseQuestionParts" :key="pIdx">
                  <strong v-if="part.bold" class="eq-focus-phrase">
                    <HintableText
                      v-if="currentItem.exerciseMode === 'choice'"
                      :text="part.text"
                      :vocabulary="vocabulary"
                      :target-lang="langStore.targetLang"
                      :get-memory-level="getWordLevel"
                      :flow-zone="flowZone"
                      mode="context"
                      :disabled="answered"
                      :pulse-first="showHintOnboarding && pIdx === firstBoldQuestionPartIdx"
                      @hint-opened="onWordHintOpened"
                    />
                    <template v-else>{{ part.text }}</template>
                  </strong>
                  <span v-else class="eq-prompt-text">
                    <HintableText
                      v-if="currentItem.exerciseMode === 'choice' && !exerciseQuestionHasEmphasis"
                      :text="part.text"
                      :vocabulary="vocabulary"
                      :target-lang="langStore.targetLang"
                      :get-memory-level="getWordLevel"
                      :flow-zone="flowZone"
                      mode="context"
                      :disabled="answered"
                      :pulse-first="showHintOnboarding && pIdx === 0"
                      @hint-opened="onWordHintOpened"
                    />
                    <template v-else>{{ part.text }}</template>
                  </span>
                </template>
              </h3>
            </div>
          </div>
        </template>

        <!-- One-time onboarding tip showing how dashed word hints work -->
        <div v-if="showHintOnboarding" class="hint-onboarding-tip">
          <span class="hot-icon">👆</span>
          <span class="hot-text">{{ $t('flow.wordHintOnboarding') }}</span>
          <button
            class="hot-close"
            type="button"
            aria-label="Close"
            @click="dismissHintOnboarding"
          >
            ×
          </button>
        </div>
      </div>

      <!-- Intro Action (single clean Next button) -->
      <div v-if="isIntroItem" class="intro-actions">
        <button
          class="btn btn-primary btn-lg intro-continue-btn"
          type="button"
          @click="continueFromIntro"
        >
          <span>{{ $t('flow.next') }}</span>
          <i class="pi pi-arrow-right"></i>
        </button>
      </div>

      <!-- Phrase Builder (Word Bank — Golden Center between Choice & Typing) -->
      <div v-else-if="isBuildItem && currentItem.buildTokens" class="build-area">
        <div
          class="build-dropzone"
          :class="{
            correct: answered && isCorrect,
            yellow: !answered && Boolean(buildYellowKind),
            wrong: answered && !isCorrect,
          }"
        >
          <span v-if="builtTokenIndices.length === 0" class="build-placeholder">
            {{ $t('flow.buildPlaceholder') }}
          </span>
          <button
            v-for="(tokIdx, pos) in builtTokenIndices"
            :key="`${tokIdx}_${pos}`"
            class="build-chip selected"
            :class="{ yellow: !answered && buildYellowPositions.includes(pos) }"
            :disabled="answered"
            type="button"
            @click="removeBuildToken(pos)"
          >
            {{ currentItem.buildTokens[tokIdx] }}
          </button>
        </div>

        <div v-if="!answered && buildYellowKind" class="yellow-nudge">
          <span class="yn-dot" aria-hidden="true"></span>
          <span class="yn-label">
            {{
              buildYellowKind === 'reorder'
                ? $t('flow.yellow.reorder')
                : buildYellowKind === 'missing_or_extra'
                  ? $t('flow.yellow.missingWord')
                  : $t('flow.yellow.wrongWord')
            }}
          </span>
        </div>

        <div class="build-bank">
          <button
            v-for="(tok, tIdx) in currentItem.buildTokens"
            :key="`${tok}_${tIdx}`"
            class="build-chip bank"
            :class="{ used: builtTokenIndices.includes(tIdx) }"
            :disabled="answered || builtTokenIndices.includes(tIdx)"
            type="button"
            @click="addBuildToken(tIdx)"
          >
            <span class="chip-idx">{{ tIdx + 1 }}</span>
            <span>{{ tok }}</span>
          </button>
        </div>

        <div v-if="!answered" class="cloze-actions">
          <button
            class="btn btn-primary cloze-check-btn"
            type="button"
            :disabled="builtTokenIndices.length === 0"
            @click="submitBuild"
          >
            {{ $t('exercise.check') }}
          </button>

          <div class="flow-input-helpers">
            <button
              v-if="!showHint"
              class="link-helper-btn"
              type="button"
              @click="revealHint"
            >
              <i class="pi pi-question-circle"></i>
              <span>{{ $t('flow.showHint') }}</span>
            </button>
            <span v-else class="hint-chip">{{ hintText }}</span>

            <button
              class="link-helper-btn muted"
              type="button"
              @click="skipAsDontKnow"
            >
              {{ $t('flow.dontKnow') }}
            </button>
          </div>
        </div>
      </div>

      <!-- Cloze Action Bar -->
      <div v-else-if="isClozeItem && !answered" class="cloze-actions">
        <button
          class="btn btn-primary cloze-check-btn"
          type="button"
          :disabled="!allClozeFilled"
          @click="submitCloze"
        >
          {{ $t('exercise.check') }}
        </button>

        <div class="flow-input-helpers">
          <button
            v-if="!showHint"
            class="link-helper-btn"
            type="button"
            @click="revealHint"
          >
            <i class="pi pi-question-circle"></i>
            <span>{{ $t('flow.showHint') }}</span>
          </button>
          <span v-else class="hint-chip">
            {{
              (currentItem.cloze?.segments || [])
                .filter((s) => s.type === 'blank')
                .map((s) => (s.text.length <= 2 ? s.text[0] + '…' : s.text.slice(0, 2) + '…'))
                .join(' · ')
            }}
          </span>

          <button
            class="link-helper-btn muted"
            type="button"
            @click="skipAsDontKnow"
          >
            {{ $t('flow.dontKnow') }}
          </button>
        </div>
      </div>

      <!-- Answer Options (Multiple Choice) -->
      <div
        v-else-if="!isTextInputItem && !isClozeItem && !isBuildItem && !isIntroItem"
        class="flow-options-grid"
      >
        <button
          v-for="(opt, idx) in currentItem.kind === 'lesson_exercise'
            ? currentItem.exercise?.options || []
            : currentItem.options || []"
          :key="opt"
          class="flow-option-btn"
          :class="{
            correct: answered && opt.trim().toLowerCase() === expectedAnswerText.trim().toLowerCase(),
            wrong: answered && selectedOption === opt && !isCorrect,
            muted: answered && selectedOption !== opt && opt.trim().toLowerCase() !== expectedAnswerText.trim().toLowerCase(),
          }"
          :disabled="answered"
          type="button"
          @click="chooseOption(opt)"
        >
          <span class="opt-num">{{ idx + 1 }}</span>
          <span class="opt-text">
            <template v-if="currentItem.kind === 'word_recognize' || currentItem.kind === 'word_listen'">
              <span class="tr-primary">{{ splitTranslationEmphasis(opt).primary }}</span><span
                v-if="splitTranslationEmphasis(opt).secondary"
                class="tr-secondary"
              >{{ splitTranslationEmphasis(opt).secondary }}</span>
            </template>
            <template v-else>{{ opt }}</template>
          </span>
        </button>
      </div>

      <!-- Text Input Area -->
      <div v-else-if="isTextInputItem" :key="currentItem.uid" class="flow-input-area">
        <div class="flow-input-row">
          <input
            ref="inputRef"
            v-model="typedAnswer"
            type="text"
            class="form-input flow-text-input"
            :class="{ yellow: !answered && Boolean(textYellowParts || yellowSynonymHint) }"
            :disabled="answered"
            :placeholder="$t('flow.typePlaceholder')"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            autofocus
          />
          <button
            v-if="!answered"
            class="btn btn-primary"
            type="button"
            :disabled="!typedAnswer.trim()"
            @click="submitText"
          >
            {{ $t('exercise.check') }}
          </button>
        </div>

        <div v-if="!answered && yellowSynonymHint" class="yellow-nudge">
          <span class="yn-dot" aria-hidden="true"></span>
          <span class="yn-label">
            {{ $t('flow.yellow.synonym', { word: yellowSynonymHint.typed }) }}
          </span>
        </div>
        <div v-else-if="!answered && textYellowParts" class="yellow-nudge">
          <span class="yn-dot" aria-hidden="true"></span>
          <span class="yn-label">{{ $t('flow.yellow.typo') }}</span>
          <span class="yn-word-chip">
            <template v-for="(part, cIdx) in textYellowParts" :key="cIdx">
              <mark v-if="part.highlight" class="char-yellow">{{ part.text }}</mark>
              <span v-else>{{ part.text }}</span>
            </template>
          </span>
        </div>

        <div v-if="!answered" class="flow-input-helpers">
          <button
            v-if="!showHint"
            class="link-helper-btn"
            type="button"
            @click="revealHint"
          >
            <i class="pi pi-question-circle"></i>
            <span>{{ $t('flow.showHint') }}</span>
          </button>
          <span v-else class="hint-chip">{{ hintText }}</span>

          <button
            class="link-helper-btn muted"
            type="button"
            @click="skipAsDontKnow"
          >
            {{ $t('flow.dontKnow') }}
          </button>
        </div>
      </div>

      <!-- Feedback Banner -->
      <div
        v-if="answered"
        class="flow-feedback"
        :class="isCorrect ? 'is-correct' : 'is-wrong'"
      >
        <div class="fb-main">
          <div class="fb-title-row">
            <i :class="isCorrect ? 'pi pi-check-circle' : 'pi pi-info-circle'"></i>
            <strong>
              {{
                isCorrect
                  ? isTypoAccepted
                    ? $t('flow.feedback.typoAccepted')
                    : $t('flow.feedback.correct')
                  : $t('flow.feedback.willRepeat')
              }}
            </strong>
          </div>

          <p
            v-if="!isClozeItem && (!isCorrect || isTypoAccepted)"
            class="fb-correct-line"
          >
            <span>{{ $t('flow.feedback.answer') }}:</span>
            <strong>{{ expectedAnswerText }}</strong>
            <button
              v-if="currentItem.word"
              class="audio-btn-inline"
              :class="{ 'is-speaking': isNormalAudioActive(currentItem.word.word) }"
              type="button"
              :aria-label="$t('listening.playNormal')"
              @click="speak(currentItem.word.word)"
            >
              🔊
            </button>
            <button
              v-else-if="currentItem.exerciseMode === 'build' || currentItem.exerciseMode === 'type'"
              class="audio-btn-inline"
              :class="{ 'is-speaking': isNormalAudioActive(expectedAnswerText) }"
              type="button"
              :aria-label="$t('listening.playNormal')"
              @click="speak(expectedAnswerText)"
            >
              🔊
            </button>
          </p>

          <p v-if="isClozeItem && currentItem.cloze" class="fb-example">
            <span class="fb-ex-target">
              <template
                v-for="(part, pIdx) in highlightFocusWordsInSentence(
                  currentItem.cloze.fullSentence,
                  currentItem.cloze.segments
                    .filter((s) => s.type === 'blank')
                    .map((s) => s.text),
                )"
                :key="pIdx"
              >
                <strong v-if="part.bold" class="ex-focus-word">{{ part.text }}</strong>
                <span v-else>{{ part.text }}</span>
              </template>
            </span>
            <button
              class="audio-btn-inline"
              :class="{ 'is-speaking': isNormalAudioActive(currentItem.cloze.fullSentence) }"
              type="button"
              :aria-label="$t('listening.playNormal')"
              @click="speak(currentItem.cloze.fullSentence)"
            >
              🔊
            </button>
            <span class="fb-ex-tr">— {{ cleanFlowTranslation(currentItem.cloze.translation) }}</span>
          </p>

          <p v-else-if="currentExample && currentItem.word" class="fb-example">
            <span class="fb-ex-target">
              <template
                v-for="(part, pIdx) in highlightFocusWordsInSentence(
                  currentExample.sentence,
                  [currentItem.word.word],
                )"
                :key="pIdx"
              >
                <strong v-if="part.bold" class="ex-focus-word">{{ part.text }}</strong>
                <span v-else>{{ part.text }}</span>
              </template>
            </span>
            <button
              class="audio-btn-inline"
              :class="{ 'is-speaking': isNormalAudioActive(currentExample.sentence) }"
              type="button"
              :aria-label="$t('listening.playNormal')"
              @click="speak(currentExample.sentence)"
            >
              🔊
            </button>
            <span class="fb-ex-tr">
              — {{ cleanFlowTranslation(currentExample.translation) }}
            </span>
          </p>

          <p v-if="activeGrammarTip" class="fb-rule-note">
            <i class="pi pi-lightbulb"></i>
            <span class="rule-note-text">
              <template v-for="(part, pIdx) in highlightedGrammarTipParts" :key="pIdx">
                <strong v-if="part.bold" class="ex-focus-word">{{ part.text }}</strong>
                <span v-else>{{ part.text }}</span>
              </template>
            </span>
          </p>
        </div>

        <button class="btn btn-primary flow-next-btn" type="button" @click="nextStep">
          <span>{{ currentIndex < queue.length - 1 ? $t('flow.next') : $t('flow.finish') }}</span>
          <i class="pi pi-arrow-right"></i>
        </button>
      </div>
    </div>

    <!-- Lesson Summary / Completion Screen -->
    <div v-else class="flow-summary content-card fade-in">
      <div class="summary-hero">
        <div class="summary-mascot-wrap">
          <CharacterAvatar
            variant="full"
            :character="summaryMascot"
            mood="happy"
            :size="112"
            :label="summaryMascotName"
          />
        </div>
        <h2>{{ $t('flow.summary.title') }}</h2>
        <p class="summary-sub">
          {{ $t('flow.summary.subtitle', { accuracy: accuracyPct, steps: totalAttempts }) }}
        </p>
      </div>

      <!-- 3 Memory Phase Counters -->
      <div class="memory-counters-grid">
        <div class="mem-counter mastered">
          <span class="mc-val">{{ lessonMemorySummary.mastered }}</span>
          <span class="mc-lbl">{{ $t('flow.summary.mastered') }}</span>
        </div>
        <div class="mem-counter in-progress">
          <span class="mc-val">{{ lessonMemorySummary.inProgress }}</span>
          <span class="mc-lbl">{{ $t('flow.summary.inProgress') }}</span>
        </div>
        <div class="mem-counter unseen">
          <span class="mc-val">{{ lessonMemorySummary.unseen }}</span>
          <span class="mc-lbl">{{ $t('flow.summary.remaining') }}</span>
        </div>
      </div>

      <p class="course-memory-note">
        {{
          $t('flow.summary.courseTotal', {
            mastered: globalMemorySummary.mastered,
            inProgress: globalMemorySummary.inProgress,
          })
        }}
      </p>

      <!-- Words Practiced in This Session -->
      <div v-if="touchedWordsList.length > 0" class="practiced-words-box">
        <h3>{{ $t('flow.summary.wordsPracticed') }}</h3>
        <div class="practiced-words-list">
          <div
            v-for="word in touchedWordsList"
            :key="word.id"
            class="pw-row"
            :class="{ 'just-mastered': justMasteredIds.includes(word.id) }"
          >
            <div class="pw-left">
              <button
                class="audio-btn-sm"
                type="button"
                :aria-label="$t('listening.playNormal')"
                @click="speak(word.word)"
              >
                🔊
              </button>
              <strong class="pw-word">{{ word.word }}</strong>
              <span class="pw-tr">— {{ cleanFlowTranslation(word.translation) }}</span>
            </div>
            <div class="pw-right">
              <span class="pw-stage" :class="progressStore.getWordMemoryStage(word.id)">
                {{ $t(stageLabelKey(word.id)) }}
              </span>
              <span class="flow-memory-dots">
                <span
                  v-for="n in 5"
                  :key="n"
                  class="mem-dot"
                  :class="{ filled: n <= progressStore.getWordMemoryLevel(word.id) }"
                ></span>
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Single seamless forward action (no choice friction) -->
      <div class="summary-actions">
        <button
          class="btn btn-primary btn-lg flow-continue-btn"
          type="button"
          @click="continueFlow"
        >
          <span>{{ $t('flow.next') }}</span>
          <i class="pi pi-arrow-right"></i>
        </button>
        <p v-if="shouldAdvanceToNextLesson" class="summary-next-hint">
          {{ $t('flow.summary.movingToNextLesson') }}
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.flow-player {
  max-width: 820px;
  margin: 0 auto;
}

@media (min-width: 1024px) {
  .flow-player {
    max-width: 100%;
    margin: 0;
  }
}

.flow-card {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  overflow: visible;
}

.flow-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.flow-progress-wrap {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 0.65rem;
}

.flow-progress-track {
  flex: 1;
  height: 8px;
  border-radius: 999px;
  background: var(--bg-subtle);
  overflow: hidden;
}

.flow-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--primary-gradient);
  transition: width 0.35s cubic-bezier(0.22, 1, 0.36, 1);
}

.flow-counter {
  font-size: 0.8rem;
  font-weight: 700;
  color: var(--muted);
  white-space: nowrap;
}

.cheatsheet-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.38rem;
  padding: 0.35rem 0.72rem;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text-h);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.16s ease;
  white-space: nowrap;
}

.cheatsheet-btn:hover {
  border-color: var(--primary);
  background: var(--primary-soft);
  color: var(--primary);
}

.flow-badge-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.flow-badge-left {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  flex-wrap: wrap;
}

.flow-zone-pill {
  font-size: 0.72rem;
  font-weight: 700;
  padding: 0.18rem 0.58rem;
  border-radius: 999px;
  letter-spacing: 0.01em;
}

.flow-zone-pill.challenge {
  background: rgba(245, 158, 11, 0.16);
  color: #d97706;
}

.flow-zone-pill.support {
  background: rgba(14, 165, 233, 0.14);
  color: #0284c7;
}

.flow-source-pill {
  font-size: 0.75rem;
  font-weight: 700;
  padding: 0.2rem 0.65rem;
  border-radius: 999px;
  letter-spacing: 0.01em;
}

.flow-source-pill.new {
  position: relative;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  background: var(--info-soft);
  color: var(--info);
}

.flow-source-pill.new::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(
    110deg,
    transparent 15%,
    rgba(186, 230, 253, 0.36) 48%,
    rgba(255, 255, 255, 0.42) 52%,
    transparent 85%
  );
  transform: translateX(-120%);
  animation: newPillShimmer 3.6s ease-in-out infinite;
  pointer-events: none;
}

@keyframes newPillShimmer {
  0%,
  35% {
    transform: translateX(-120%);
  }
  75%,
  100% {
    transform: translateX(130%);
  }
}

.flow-source-pill.reinforce {
  background: var(--accent-bg);
  color: var(--accent);
}

.flow-source-pill.review {
  background: var(--success-soft);
  color: var(--success);
}

.flow-source-pill.lesson_phrase {
  background: var(--warning-soft);
  color: var(--warning);
}

.flow-source-pill.retry {
  background: var(--danger-soft);
  color: var(--danger);
}

.flow-memory-dots {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.mem-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--border);
  transition: background 0.2s ease;
}

.mem-dot.filled {
  background: var(--success);
}

.flow-prompt-area {
  text-align: center;
  padding: 0.6rem 0.25rem;
  overflow: visible;
}

/* Character + Speech Bubble Scene (horizontal for 1-screen fit) */
.flow-character-scene {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 0.9rem;
  max-width: 660px;
  margin: 0.15rem auto 0;
  overflow: visible;
}

.flow-scene-char {
  flex-shrink: 0;
}

.flow-speech-bubble {
  position: relative;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 540px;
  padding: 0.72rem 1.05rem;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1.5px solid var(--border);
  text-align: left;
  overflow: visible;
}

.flow-speech-bubble.is-listen {
  text-align: center;
}

.flow-speech-bubble::before {
  content: "";
  position: absolute;
  left: -9px;
  bottom: 18px;
  width: 0;
  height: 0;
  border-top: 7px solid transparent;
  border-bottom: 7px solid transparent;
  border-right: 9px solid var(--border);
}

.flow-speech-bubble::after {
  content: "";
  position: absolute;
  left: -7px;
  bottom: 19px;
  width: 0;
  height: 0;
  border-top: 6px solid transparent;
  border-bottom: 6px solid transparent;
  border-right: 8px solid var(--bg-subtle);
}

.flow-speech-bubble .cloze-sentence {
  margin: 0 0 0.45rem;
  line-height: 1.95;
}

.flow-speech-bubble .cloze-translation {
  justify-content: flex-start;
}

.flow-speech-bubble .flow-listen-reveal {
  margin-top: 0.55rem;
}

.hint-onboarding-tip {
  margin: 0.85rem auto 0;
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  max-width: 100%;
  padding: 0.42rem 0.72rem;
  border-radius: 999px;
  background: var(--primary-soft);
  border: 1px dashed rgba(99, 102, 241, 0.45);
  color: var(--primary);
  font-size: 0.8rem;
  font-weight: 600;
  line-height: 1.3;
  text-align: left;
}

.hot-icon {
  font-size: 0.92rem;
  flex-shrink: 0;
}

.hot-text {
  color: var(--text-h);
}

.hot-close {
  border: none;
  background: transparent;
  color: var(--muted);
  font-size: 1.05rem;
  line-height: 1;
  padding: 0 0.15rem;
  cursor: pointer;
  flex-shrink: 0;
}

.hot-close:hover {
  color: var(--text-h);
}

.flow-instruction {
  font-size: 0.88rem;
  color: var(--muted);
  margin: 0 0 0.65rem;
}

.flow-target-word-row {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  flex-wrap: wrap;
}

.flow-big-word {
  font-family: var(--font-display);
  font-size: 1.95rem;
  font-weight: 800;
  color: var(--text-h);
  margin: 0;
  line-height: 1.2;
}

.intro-translation-card {
  margin: 0.75rem auto 0;
  display: inline-block;
  padding: 0.55rem 1.2rem;
  border-radius: var(--radius-md);
  background: var(--primary-soft);
  border: 1.5px solid rgba(99, 102, 241, 0.35);
  color: var(--text-h);
  font-size: 1.15rem;
  font-weight: 400;
  line-height: 1.35;
}

.tr-primary {
  font-weight: 700;
  color: inherit;
}

.tr-secondary {
  font-weight: 400;
  color: var(--muted);
  font-size: 0.92em;
}

.tr-secondary-heading {
  font-weight: 400;
  color: var(--muted);
  font-size: 0.72em;
}

.intro-example-box {
  margin: 0.9rem auto 0;
  width: 100%;
  max-width: 480px;
  padding: 0.7rem 1rem;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.intro-ex-top {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}

.intro-ex-sentence {
  font-size: 0.96rem;
  font-weight: 400;
  color: var(--text);
}

.ex-focus-word {
  font-weight: 700;
  color: var(--text-h);
}

.intro-ex-translation {
  font-size: 0.88rem;
  color: var(--muted);
}

.inline-rule-note {
  margin: 0.75rem auto 0;
  width: 100%;
  max-width: 480px;
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 0.6rem 0.9rem;
  border-radius: var(--radius-md);
  background: var(--warning-soft);
  color: var(--text);
  font-size: 0.83rem;
  font-weight: 400;
  line-height: 1.4;
  text-align: left;
}

.inline-rule-note i {
  color: var(--warning);
  margin-top: 0;
  font-size: 1em;
  height: 1.4em;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  animation: bulbGlow 3.6s ease-in-out infinite;
  will-change: opacity, filter, transform;
}

.fb-rule-note {
  margin: 0.3rem 0 0;
  display: flex;
  align-items: flex-start;
  gap: 0.4rem;
  font-size: 0.82rem;
  color: var(--text);
  line-height: 1.4;
  padding-top: 0.3rem;
  border-top: 1px dashed var(--border);
}

.fb-rule-note i {
  color: var(--warning);
  margin-top: 0;
  font-size: 1em;
  height: 1.4em;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  animation: bulbGlow 3.6s ease-in-out infinite;
  will-change: opacity, filter, transform;
}

@keyframes bulbGlow {
  0%,
  100% {
    opacity: 0.42;
    color: var(--warning);
    filter: drop-shadow(0 0 0 rgba(251, 191, 36, 0));
    transform: scale(0.97);
  }
  50% {
    opacity: 1;
    color: #fde047;
    filter: drop-shadow(0 0 6px rgba(251, 191, 36, 0.85))
      drop-shadow(0 0 12px rgba(245, 158, 11, 0.45));
    transform: scale(1.06);
  }
}

@media (prefers-reduced-motion: reduce) {
  .inline-rule-note i,
  .fb-rule-note i,
  .flow-source-pill.new::after,
  .audio-circle-btn.is-speaking,
  .listen-primary-btn.is-speaking,
  .listen-slow-btn.is-speaking,
  .audio-btn-inline.is-speaking {
    animation: none;
  }
}

.intro-actions {
  display: flex;
  justify-content: center;
}

.intro-continue-btn {
  min-width: 200px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
}

.flow-exercise-question {
  font-size: 1.22rem;
  font-weight: 700;
  color: var(--text-h);
  margin: 0;
  line-height: 1.45;
}

.flow-exercise-question.has-emphasis {
  font-weight: 400;
  color: var(--text);
}

.eq-focus-phrase {
  font-weight: 700;
  color: var(--text-h);
}

.cloze-sentence {
  font-size: 1.32rem;
  font-weight: 700;
  color: var(--text-h);
  line-height: 2.2;
  margin: 0.25rem 0 0.65rem;
  word-break: break-word;
}

.cloze-blank-wrap {
  display: inline-flex;
  align-items: baseline;
  gap: 0.3rem;
  margin: 0 0.12rem;
  vertical-align: baseline;
}

.cloze-inline-input {
  display: inline-block;
  min-width: 6.5ch;
  max-width: 100%;
  padding: 0.14rem 0.5rem;
  border-radius: 8px;
  border: 2px solid var(--primary);
  background: var(--bg-subtle);
  color: var(--text-h);
  font-family: inherit;
  font-size: 1.15rem;
  font-weight: 700;
  text-align: center;
  line-height: 1.35;
  outline: none;
  transition: border-color 0.16s ease, background 0.16s ease, box-shadow 0.16s ease;
}

.cloze-inline-input:focus {
  box-shadow: 0 0 0 3px var(--primary-soft);
  background: var(--bg-card);
}

.cloze-inline-input.correct {
  border-color: var(--option-correct-border);
  background: var(--option-correct-bg);
  color: var(--success);
}

.cloze-inline-input.yellow,
.flow-text-input.yellow {
  border-color: var(--warning);
  background: var(--warning-soft);
  box-shadow: 0 0 0 3px var(--warning-soft);
}

.build-dropzone.yellow {
  border-style: solid;
  border-color: var(--warning);
  background: var(--warning-soft);
}

.build-chip.selected.yellow {
  border-color: var(--warning);
  background: var(--warning-soft);
  color: var(--warning);
  box-shadow: 0 0 0 2px var(--warning-soft);
}

.yellow-nudge {
  margin: 0.55rem auto 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  padding: 0.42rem 0.8rem;
  border-radius: var(--radius-sm);
  background: var(--warning-soft);
  border: 1px solid rgba(217, 119, 6, 0.4);
  color: var(--text-h);
  font-size: 0.86rem;
  font-weight: 600;
}

.yn-dot {
  width: 9px;
  height: 9px;
  border-radius: 999px;
  background: var(--warning);
  flex-shrink: 0;
}

.yn-words {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.yn-word-chip {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 0.96rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  padding: 0.1rem 0.45rem;
  border-radius: 6px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  color: var(--text-h);
}

.char-yellow {
  background: var(--warning);
  color: #0f172a;
  padding: 0 0.18rem;
  border-radius: 4px;
  font-weight: 800;
}

.cloze-inline-input.wrong {
  border-color: var(--option-wrong-border);
  background: var(--option-wrong-bg);
  color: var(--danger);
  text-decoration: line-through;
}

.cloze-correction {
  display: inline-block;
  box-sizing: border-box;
  padding: 0.14rem 0.5rem;
  border-radius: 8px;
  background: var(--option-correct-bg);
  border: 2px solid var(--option-correct-border);
  color: var(--success);
  font-size: 1.15rem;
  font-weight: 700;
  line-height: 1.35;
  text-align: center;
}

/* Wrong answer chip shrinks to its text so it matches the green correction chip */
.cloze-inline-input.wrong {
  min-width: 0;
  box-shadow: none;
}

.cloze-translation {
  margin: 0;
  font-size: 0.98rem;
  color: var(--muted);
  font-weight: 500;
  line-height: 1.45;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.cloze-register-note {
  font-size: 0.84rem;
  font-weight: 600;
  color: var(--primary);
  background: var(--primary-soft);
  padding: 0.08rem 0.5rem;
  border-radius: 999px;
}

.cloze-actions {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.cloze-check-btn {
  align-self: center;
  min-width: 180px;
}

.build-area {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
}

.build-dropzone {
  min-height: 58px;
  padding: 0.65rem 0.85rem;
  border-radius: var(--radius-md);
  border: 1.5px dashed var(--border);
  background: var(--bg-subtle);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  transition: border-color 0.16s ease, background 0.16s ease;
}

.build-dropzone.correct {
  border-style: solid;
  border-color: var(--option-correct-border);
  background: var(--option-correct-bg);
}

.build-dropzone.wrong {
  border-style: solid;
  border-color: var(--option-wrong-border);
  background: var(--option-wrong-bg);
}

.build-placeholder {
  font-size: 0.88rem;
  color: var(--muted);
}

.build-bank {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
}

.build-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.5rem 0.85rem;
  border-radius: 10px;
  border: 1.5px solid var(--border);
  background: var(--bg-card);
  color: var(--text-h);
  font-size: 0.96rem;
  font-weight: 700;
  cursor: pointer;
  transition: transform 0.14s ease, border-color 0.14s ease, background 0.14s ease, opacity 0.14s ease;
}

.build-chip.bank:hover:not(:disabled) {
  border-color: var(--primary);
  background: var(--primary-soft);
  transform: translateY(-1px);
}

.build-chip.selected {
  border-color: var(--primary);
  background: var(--primary-soft);
  color: var(--primary);
}

.build-chip.used {
  opacity: 0.28;
  cursor: default;
  border-style: dashed;
}

.chip-idx {
  font-size: 0.7rem;
  font-weight: 700;
  color: var(--muted);
  opacity: 0.8;
}

.flow-phonetic {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 0.9rem;
  color: var(--muted);
  margin-top: 0.35rem;
}

.audio-circle-btn {
  width: 44px;
  height: 44px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  cursor: pointer;
  font-size: 1.25rem;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.14s ease, border-color 0.14s ease;
}

.audio-circle-btn.slow {
  font-size: 1.55rem;
}

.turtle-circle-glyph {
  display: inline-block;
  line-height: 1;
  transform: translateY(-0.14em);
}

.audio-circle-btn:hover {
  border-color: var(--primary);
  transform: scale(1.06);
}

.audio-circle-btn.is-speaking {
  border-color: var(--primary);
  animation: audioRingGlow 1.5s ease-in-out infinite;
}

.audio-circle-btn.slow.is-speaking {
  border-color: var(--translation-color);
  animation: turtleRingGlow 2.3s ease-in-out infinite;
}

.listen-primary-btn.is-speaking {
  animation: audioRingGlow 1.5s ease-in-out infinite;
}

.listen-slow-btn.is-speaking {
  border-color: var(--translation-color);
  animation: turtleRingGlow 2.3s ease-in-out infinite;
}

.audio-btn-inline.is-speaking {
  background: var(--primary-soft-strong);
  animation: audioRingGlow 1.5s ease-in-out infinite;
}

@keyframes audioRingGlow {
  0%,
  100% {
    box-shadow:
      0 0 0 0 rgba(99, 102, 241, 0.35),
      0 0 6px rgba(129, 140, 248, 0.25);
  }
  50% {
    box-shadow:
      0 0 0 6px rgba(99, 102, 241, 0.16),
      0 0 16px rgba(129, 140, 248, 0.55);
  }
}

@keyframes turtleRingGlow {
  0%,
  100% {
    box-shadow:
      0 0 0 0 rgba(45, 212, 191, 0.32),
      0 0 6px rgba(45, 212, 191, 0.22);
  }
  50% {
    box-shadow:
      0 0 0 6px rgba(45, 212, 191, 0.16),
      0 0 16px rgba(45, 212, 191, 0.55);
  }
}

.turtle-emoji {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 1.35rem;
  line-height: 1;
  transform: translateY(-0.12em);
}

.flow-listen-controls {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.65rem;
  flex-wrap: wrap;
}

.listen-primary-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  height: 44px;
  padding: 0 1.4rem;
  border-radius: 999px;
  border: none;
  background: var(--primary-solid);
  color: var(--primary-on-solid);
  font-size: 1rem;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
  box-shadow: 0 4px 14px rgba(79, 70, 229, 0.32);
  transition: transform 0.15s ease;
}

.listen-primary-btn i {
  display: inline-flex;
  align-items: center;
  font-size: 1.05rem;
  line-height: 1;
}

.listen-primary-btn:hover {
  transform: translateY(-1px);
}

.listen-slow-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  height: 44px;
  padding: 0 1.15rem;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text-h);
  font-size: 0.92rem;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: border-color 0.15s ease, transform 0.15s ease;
}

.listen-slow-btn:hover {
  border-color: var(--primary);
  transform: translateY(-1px);
}

.flow-listen-reveal {
  margin-top: 0.85rem;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  font-size: 1.05rem;
  color: var(--text-h);
}

.flow-options-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 0.65rem;
}

.flow-option-btn {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  padding: 0.85rem 1rem;
  border-radius: var(--radius-md);
  border: 1.5px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text-h);
  font-size: 0.96rem;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
  transition: all 0.16s ease;
}

.flow-option-btn:hover:not(:disabled) {
  border-color: var(--primary);
  background: var(--primary-soft);
  transform: translateY(-1px);
}

.flow-option-btn.correct {
  border-color: var(--option-correct-border);
  background: var(--option-correct-bg);
  color: #15803d;
}

.flow-option-btn.wrong {
  border-color: var(--option-wrong-border);
  background: var(--option-wrong-bg);
  color: #b91c1c;
}

.flow-option-btn.muted {
  opacity: 0.52;
}

.opt-num {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 0.74rem;
  font-weight: 700;
  color: var(--muted);
  flex-shrink: 0;
}

.opt-text {
  line-height: 1.3;
}

.flow-input-area {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.flow-input-row {
  display: flex;
  gap: 0.55rem;
}

.flow-text-input {
  flex: 1;
  font-size: 1.02rem;
}

.flow-input-helpers {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.link-helper-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  border: none;
  background: transparent;
  color: var(--primary);
  font-size: 0.84rem;
  font-weight: 600;
  cursor: pointer;
  padding: 0.2rem 0.3rem;
}

.link-helper-btn.muted {
  color: var(--muted);
}

.hint-chip {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 0.86rem;
  font-weight: 700;
  padding: 0.2rem 0.55rem;
  border-radius: 6px;
  background: var(--primary-soft);
  color: var(--primary);
}

.flow-feedback {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.95rem 1.1rem;
  border-radius: var(--radius-md);
  border: 1.5px solid var(--border);
  flex-wrap: wrap;
}

.flow-feedback.is-correct {
  background: var(--feedback-correct-bg);
  border-color: var(--feedback-correct-border);
}

.flow-feedback.is-wrong {
  background: var(--feedback-wrong-bg);
  border-color: var(--feedback-wrong-border);
}

.fb-main {
  flex: 1;
  min-width: 210px;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.fb-title-row {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.96rem;
  color: var(--text-h);
}

.flow-feedback.is-correct .fb-title-row i {
  color: var(--success);
}

.flow-feedback.is-wrong .fb-title-row i {
  color: var(--danger);
}

.fb-correct-line {
  margin: 0;
  font-size: 0.9rem;
  color: var(--text);
  display: flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}

.fb-example {
  margin: 0.15rem 0 0;
  font-size: 0.86rem;
  color: var(--text);
  line-height: 1.4;
}

.fb-ex-target {
  font-weight: 400;
  color: var(--text);
}

.fb-ex-tr {
  color: var(--muted);
}

.fb-explanation {
  margin: 0.15rem 0 0;
  font-size: 0.85rem;
  color: var(--text);
}

.flow-next-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  flex-shrink: 0;
}

/* Summary */
.flow-summary {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.summary-hero {
  text-align: center;
}

.summary-mascot-wrap {
  display: inline-flex;
  align-items: flex-end;
  justify-content: center;
  margin-bottom: 0.55rem;
}

.summary-hero h2 {
  margin: 0 0 0.25rem;
  color: var(--text-h);
}

.summary-sub {
  margin: 0;
  color: var(--muted);
  font-size: 0.94rem;
}

.memory-counters-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 0.7rem;
}

.mem-counter {
  padding: 0.9rem 0.75rem;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.mem-counter.mastered {
  border-color: rgba(22, 163, 74, 0.35);
  background: var(--success-soft);
}

.mem-counter.in-progress {
  border-color: rgba(217, 119, 6, 0.35);
  background: var(--warning-soft);
}

.mc-val {
  font-family: var(--font-display);
  font-size: 1.55rem;
  font-weight: 800;
  color: var(--text-h);
  line-height: 1.1;
}

.mc-lbl {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--muted);
}

.course-memory-note {
  text-align: center;
  font-size: 0.84rem;
  color: var(--muted);
  margin: -0.4rem 0 0;
}

.practiced-words-box h3 {
  font-size: 0.95rem;
  color: var(--text-h);
  margin: 0 0 0.6rem;
}

.practiced-words-list {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.pw-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem;
  padding: 0.55rem 0.75rem;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  flex-wrap: wrap;
}

.pw-row.just-mastered {
  border-color: var(--success);
  background: var(--success-soft);
}

.pw-left {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
}

.pw-word {
  color: var(--text-h);
  font-size: 0.92rem;
}

.pw-tr {
  color: var(--muted);
  font-size: 0.86rem;
}

.pw-right {
  display: flex;
  align-items: center;
  gap: 0.55rem;
}

.pw-stage {
  font-size: 0.72rem;
  font-weight: 700;
  padding: 0.15rem 0.5rem;
  border-radius: 999px;
  background: var(--bg-card);
  color: var(--muted);
}

.pw-stage.long {
  background: var(--success-soft);
  color: var(--success);
}

.pw-stage.medium {
  background: var(--warning-soft);
  color: var(--warning);
}

.pw-stage.short {
  background: var(--info-soft);
  color: var(--info);
}

.summary-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.45rem;
}

.flow-continue-btn {
  min-width: 220px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
}

.summary-next-hint {
  margin: 0;
  font-size: 0.82rem;
  color: var(--muted);
}

.audio-btn-inline {
  border: none;
  background: transparent;
  cursor: pointer;
  padding: 0 0.2rem;
  font-size: 0.92rem;
}

.audio-btn-sm {
  border: none;
  background: transparent;
  cursor: pointer;
  padding: 0.1rem;
  font-size: 0.9rem;
}

@media (max-width: 600px) {
  .flow-character-scene {
    gap: 0.6rem;
  }

  .flow-scene-char {
    height: 72px !important;
  }

  .flow-speech-bubble {
    padding: 0.6rem 0.8rem;
  }

  .flow-options-grid {
    grid-template-columns: 1fr;
  }

  .flow-big-word {
    font-size: 1.55rem;
  }

  .cloze-sentence {
    font-size: 1.12rem;
    line-height: 2.1;
  }

  .cloze-inline-input {
    font-size: 1rem;
    padding: 0.12rem 0.4rem;
  }

  .cloze-check-btn {
    width: 100%;
  }

  .flow-input-row {
    flex-direction: column;
  }

  .flow-feedback {
    flex-direction: column;
    align-items: stretch;
  }

  .flow-next-btn {
    justify-content: center;
  }

  .memory-counters-grid {
    gap: 0.45rem;
  }

  .mc-val {
    font-size: 1.3rem;
  }
}
</style>
