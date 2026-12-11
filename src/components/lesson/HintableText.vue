<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from "vue";
import type { DictionaryWord } from "../../utils/types";
import type { FlowZone } from "../../utils/flowEngine";
import { splitTranslationEmphasis } from "../../utils/flowText";

const props = withDefaults(
  defineProps<{
    text: string;
    targetWord?: DictionaryWord;
    vocabulary: DictionaryWord[];
    targetLang: string;
    getMemoryLevel: (wordId: number) => number;
    flowZone: FlowZone;
    mode?: "target-word" | "context";
    excludeWordIds?: number[];
    disabled?: boolean;
    pulseFirst?: boolean;
  }>(),
  {
    mode: "context",
    excludeWordIds: () => [],
    disabled: false,
    pulseFirst: false,
  },
);

const emit = defineEmits<{
  (e: "hint-opened", payload: { wordId: number; isTarget: boolean }): void;
}>();

const openKey = ref<string | null>(null);
const pinnedKey = ref<string | null>(null);

function cleanVariants(raw: string): string[] {
  return raw
    .split(/[/,]/)
    .map((s) => s.replace(/\([^)]*\)/g, "").trim().toLowerCase())
    .filter((s) => s.length >= 2);
}

const vocabLookup = computed(() => {
  const exact = new Map<string, DictionaryWord>();
  const stems = new Map<string, DictionaryWord>();

  for (const w of props.vocabulary) {
    const variants = cleanVariants(w.word);
    for (const v of variants) {
      if (!exact.has(v)) exact.set(v, w);
      if (props.targetLang === "ru" && !v.includes(" ") && v.length >= 4) {
        const stemLen = v.length >= 6 ? v.length - 2 : v.length - 1;
        const stem = v.slice(0, stemLen);
        if (!stems.has(stem)) stems.set(stem, w);
      }
    }
  }
  return { exact, stems };
});

function isWordHintAllowed(word: DictionaryWord): boolean {
  if (props.disabled) return false;
  const lvl = props.getMemoryLevel(word.id);

  if (props.mode === "target-word") {
    // Always allow hint on a brand-new unseen word (level 0) so the user learns instead of guessing blindly
    if (lvl === 0) return true;
    // Gradually fade out hints in short-term memory & disable in challenge / medium+ levels
    if (lvl <= 2 && props.flowZone !== "challenge") return true;
    return false;
  }

  // Context mode (surrounding words inside sentences & exercise prompts)
  if (props.excludeWordIds.includes(word.id)) return false;
  if (props.flowZone === "challenge") {
    return lvl <= 1;
  }
  // Fade out automatically once word reaches strong medium/long-term mastery (level >= 4)
  return lvl < 4;
}

function matchesTargetScript(token: string): boolean {
  if (props.targetLang === "ru") {
    return /[а-яё]/i.test(token);
  }
  return /[a-z]/i.test(token) && !/[а-яё]/i.test(token);
}

const ID_GRAMMAR_HINTS: Record<string, DictionaryWord> = {
  seorang: {
    id: -101,
    word: "seorang",
    pronunciation: "/səoraŋ/",
    translation: "один, счётное слово для людей (ставится перед профессией, на русский не переводится)",
    category: "number",
    frequency: 0,
    examples: [],
    lessonIds: [],
  },
  sebuah: {
    id: -102,
    word: "sebuah",
    pronunciation: "/səbuah/",
    translation: "один, счётное слово для предметов",
    category: "number",
    frequency: 0,
    examples: [],
    lessonIds: [],
  },
  seekor: {
    id: -103,
    word: "seekor",
    pronunciation: "/səekor/",
    translation: "один, счётное слово для животных",
    category: "number",
    frequency: 0,
    examples: [],
    lessonIds: [],
  },
};

function lookupWord(token: string): DictionaryWord | null {
  if (!matchesTargetScript(token)) return null;
  const lower = token.toLowerCase();
  if (lower.length < 2) return null;

  const { exact, stems } = vocabLookup.value;
  const direct = exact.get(lower);
  if (direct) return direct;

  if (props.targetLang === "id") {
    const grammarHint = ID_GRAMMAR_HINTS[lower];
    if (grammarHint) return grammarHint;

    // Possessive / definite suffix -nya fallback (e.g. mobilnya -> mobil + -nya)
    if (lower.endsWith("nya") && lower.length >= 6) {
      const rootWord = exact.get(lower.slice(0, -3));
      if (rootWord) {
        const primary = splitTranslationEmphasis(rootWord.translation).primary;
        return {
          ...rootWord,
          id: -(1000 + rootWord.id),
          word: token,
          translation: `${primary}, его/её/этот (-nya)`,
          pronunciation: "",
        };
      }
    }
  }

  // Cyrillic inflection lookup (e.g., "книгу" -> "книга")
  if (props.targetLang === "ru" && lower.length >= 4) {
    for (let trim = 1; trim <= 3; trim++) {
      if (lower.length - trim < 3) break;
      const prefix = lower.slice(0, lower.length - trim);
      const found = stems.get(prefix);
      if (found) return found;
    }
  }

  return null;
}

interface RenderPiece {
  key: string;
  text: string;
  word?: DictionaryWord;
  hintable: boolean;
  isFirstHintable: boolean;
}

const pieces = computed<RenderPiece[]>(() => {
  if (props.mode === "target-word" && props.targetWord) {
    const allowed = isWordHintAllowed(props.targetWord);
    return [
      {
        key: `target_${props.targetWord.id}`,
        text: props.text,
        word: props.targetWord,
        hintable: allowed,
        isFirstHintable: allowed,
      },
    ];
  }

  const rawTokens = props.text.match(/([\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*|[^\p{L}\p{N}]+)/gu) || [
    props.text,
  ];

  let foundFirst = false;
  return rawTokens.map((tok, idx) => {
    const matched = lookupWord(tok);
    const hintable = Boolean(matched && isWordHintAllowed(matched));
    const isFirstHintable = hintable && !foundFirst;
    if (isFirstHintable) foundFirst = true;

    return {
      key: `tok_${idx}_${tok}`,
      text: tok,
      word: matched || undefined,
      hintable,
      isFirstHintable,
    };
  });
});

function openHint(key: string, word: DictionaryWord) {
  openKey.value = key;
  emit("hint-opened", {
    wordId: word.id,
    isTarget: props.mode === "target-word",
  });
}

function onPointerEnter(e: PointerEvent, key: string, word: DictionaryWord) {
  if (e.pointerType !== "mouse") return;
  if (!pinnedKey.value) {
    openHint(key, word);
  }
}

function onPointerLeave(e: PointerEvent, key: string) {
  if (e.pointerType !== "mouse") return;
  if (pinnedKey.value !== key && openKey.value === key) {
    openKey.value = null;
  }
}

function onToggleClick(key: string, word: DictionaryWord) {
  if (pinnedKey.value === key) {
    pinnedKey.value = null;
    openKey.value = null;
  } else {
    pinnedKey.value = key;
    openHint(key, word);
  }
}

function closeAll() {
  openKey.value = null;
  pinnedKey.value = null;
}

onMounted(() => {
  document.addEventListener("click", closeAll);
});

onUnmounted(() => {
  document.removeEventListener("click", closeAll);
});
</script>

<template>
  <span class="hintable-text">
    <template v-for="piece in pieces" :key="piece.key">
      <span
        v-if="piece.hintable && piece.word"
        class="hint-word"
        :class="{
          active: openKey === piece.key,
          'hint-pulse': pulseFirst && piece.isFirstHintable && openKey !== piece.key,
        }"
        role="button"
        tabindex="0"
        @pointerenter="onPointerEnter($event, piece.key, piece.word)"
        @pointerleave="onPointerLeave($event, piece.key)"
        @click.stop="onToggleClick(piece.key, piece.word)"
        @keydown.enter.stop.prevent="onToggleClick(piece.key, piece.word)"
        @keydown.space.stop.prevent="onToggleClick(piece.key, piece.word)"
      >
        <span class="hint-word-label">{{ piece.text }}</span>

        <transition name="hint-pop">
          <span
            v-if="openKey === piece.key"
            class="word-hint-popover"
            role="tooltip"
            @click.stop
          >
            <span class="whp-translation">
              <strong class="whp-primary">{{ splitTranslationEmphasis(piece.word.translation).primary }}</strong><span
                v-if="splitTranslationEmphasis(piece.word.translation).secondary"
                class="whp-secondary"
              >{{ splitTranslationEmphasis(piece.word.translation).secondary }}</span>
            </span>
            <span v-if="piece.word.pronunciation" class="whp-phonetic">
              {{ piece.word.pronunciation }}
            </span>
          </span>
        </transition>
      </span>
      <span v-else>{{ piece.text }}</span>
    </template>
  </span>
</template>

<style scoped>
.hintable-text {
  display: inline;
}

.hint-word {
  position: relative;
  display: inline-block;
  border-bottom: 2px dashed rgba(99, 102, 241, 0.55);
  padding-bottom: 1px;
  border-radius: 3px;
  cursor: help;
  transition: border-color 0.16s ease, background-color 0.16s ease;
  -webkit-tap-highlight-color: transparent;
}

.hint-word:hover,
.hint-word.active,
.hint-word:focus-visible {
  border-bottom-color: var(--primary);
  background-color: var(--primary-soft);
  outline: none;
}

.hint-word.hint-pulse {
  animation: hintDashPulse 2.1s ease-in-out infinite;
}

@keyframes hintDashPulse {
  0%,
  100% {
    border-bottom-color: rgba(99, 102, 241, 0.45);
    background-color: transparent;
  }
  50% {
    border-bottom-color: var(--primary);
    background-color: var(--primary-soft);
  }
}

.word-hint-popover {
  position: absolute;
  bottom: calc(100% + 9px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 60;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.15rem;
  width: max-content;
  max-width: min(230px, 78vw);
  padding: 0.45rem 0.72rem;
  border-radius: 10px;
  background: var(--bg-card);
  border: 1.5px solid var(--primary);
  box-shadow: 0 10px 26px rgba(15, 23, 42, 0.18);
  text-align: center;
  font-family: var(--font-sans, inherit);
  font-size: 0.86rem;
  font-weight: 600;
  line-height: 1.3;
  color: var(--text-h);
  white-space: normal;
  pointer-events: auto;
}

.word-hint-popover::after {
  content: "";
  position: absolute;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  border-width: 6px 6px 0 6px;
  border-style: solid;
  border-color: var(--primary) transparent transparent transparent;
}

.whp-translation {
  color: var(--text-h);
  font-weight: 400;
}

.whp-primary {
  color: var(--text-h);
  font-weight: 700;
}

.whp-secondary {
  color: var(--muted);
  font-weight: 400;
  font-size: 0.9em;
}

.whp-phonetic {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 0.74rem;
  font-weight: 500;
  color: var(--muted);
}

.hint-pop-enter-active,
.hint-pop-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}

.hint-pop-enter-from,
.hint-pop-leave-to {
  opacity: 0;
  transform: translate(-50%, 4px);
}
</style>
