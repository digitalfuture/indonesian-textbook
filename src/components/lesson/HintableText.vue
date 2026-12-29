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
    mode?: "target-word" | "context" | "dialogue";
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
const openBelow = ref(false);
const popAlign = ref<"center" | "left" | "right">("center");

function cleanVariants(raw: string): string[] {
  return raw
    .split(/[/,]/)
    .map((s) => s.replace(/\([^)]*\)/g, "").replace(/[?!.,]+$/g, "").trim().toLowerCase())
    .filter((s) => s.length >= 1);
}

const vocabLookup = computed(() => {
  const exact = new Map<string, DictionaryWord>();
  const stems = new Map<string, DictionaryWord>();
  const idBareRoots = new Map<string, DictionaryWord>();
  let maxPhraseWords = 1;

  for (const w of props.vocabulary) {
    const variants = cleanVariants(w.word);
    for (const v of variants) {
      const normalized = v.replace(/\s+/g, " ");
      if (!exact.has(normalized)) exact.set(normalized, w);
      if (normalized.includes(" ")) {
        const wc = normalized.split(" ").length;
        if (wc > maxPhraseWords && wc <= 4) {
          maxPhraseWords = wc;
        }
      } else {
        if (props.targetLang === "ru" && normalized.length >= 4) {
          const stemLen = normalized.length >= 6 ? normalized.length - 2 : normalized.length - 1;
          const stem = normalized.slice(0, stemLen);
          if (!stems.has(stem)) stems.set(stem, w);
        }
        // Reverse root map for Indonesian prefixed verbs stored in dictionary (e.g. melakukan -> lakukan, membaca -> baca)
        if (props.targetLang === "id" && normalized.length >= 6) {
          for (const pre of ["meng", "meny", "mem", "men", "me", "ber"]) {
            if (normalized.startsWith(pre) && normalized.length - pre.length >= 3) {
              const bare = normalized.slice(pre.length);
              if (!idBareRoots.has(bare)) idBareRoots.set(bare, w);
              if (pre === "mem" && !idBareRoots.has("p" + bare)) idBareRoots.set("p" + bare, w);
              if (pre === "men" && !idBareRoots.has("t" + bare)) idBareRoots.set("t" + bare, w);
              if (pre === "meny" && !idBareRoots.has("s" + bare)) idBareRoots.set("s" + bare, w);
              if (pre === "meng" && !idBareRoots.has("k" + bare)) idBareRoots.set("k" + bare, w);
              break;
            }
          }
        }
      }
    }
  }
  return { exact, stems, idBareRoots, maxPhraseWords };
});

function isWordHintAllowed(word: DictionaryWord): boolean {
  if (props.disabled) return false;
  if (props.mode === "dialogue") {
    return !props.excludeWordIds.includes(word.id);
  }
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
  if (lower.length < 1) return null;

  const { exact, stems, idBareRoots } = vocabLookup.value;
  const direct = exact.get(lower);
  if (direct) return direct;
  if (lower.length < 2) return null;

  if (props.targetLang === "id") {
    const bareMatch = idBareRoots.get(lower);
    if (bareMatch) return bareMatch;
    if (props.mode !== "dialogue") {
      const grammarHint = ID_GRAMMAR_HINTS[lower];
      if (grammarHint) return grammarHint;
    }

    // Possessive / definite suffix -nya (with or without hyphen, e.g. mobilnya, AC-nya)
    const nyaMatch = lower.match(/^(.+?)-?nya$/);
    if (nyaMatch && nyaMatch[1].length >= 2) {
      const rootWord = exact.get(nyaMatch[1]);
      if (rootWord) {
        const primary = splitTranslationEmphasis(rootWord.translation).primary;
        return {
          ...rootWord,
          id: -(1000 + Math.abs(rootWord.id)),
          word: token,
          translation: `${primary}, его/её/этот (-nya)`,
          pronunciation: "",
        };
      }
    }

    // Clitic particles -lah / -kah / -pun (e.g. baiklah -> baik, apakah -> apa)
    for (const clitic of ["lah", "kah", "pun"]) {
      if (lower.endsWith(clitic) && lower.length > clitic.length + 2) {
        const rootWord = exact.get(lower.slice(0, -clitic.length));
        if (rootWord) return rootWord;
      }
    }

    // Superlative ter- (e.g. terdekat -> dekat)
    if (lower.startsWith("ter") && lower.length >= 6) {
      const rootWord = exact.get(lower.slice(3));
      if (rootWord) {
        const primary = splitTranslationEmphasis(rootWord.translation).primary;
        return {
          ...rootWord,
          id: -(2000 + Math.abs(rootWord.id)),
          word: token,
          translation: `самый ${primary} (ter- + ${rootWord.word})`,
          pronunciation: "",
        };
      }
    }

    // Common Indonesian verbal/nominal affixes resolved strictly to existing dictionary roots
    const candidateRoots: string[] = [];
    const prefixes = ["meng", "meny", "mem", "men", "me", "ber", "bel", "be", "di", "pe", "ke"];
    const suffixes = ["kan", "an", "i"];

    for (const suf of suffixes) {
      if (lower.endsWith(suf) && lower.length - suf.length >= 3) {
        candidateRoots.push(lower.slice(0, -suf.length));
      }
    }
    for (const pre of prefixes) {
      if (lower.startsWith(pre) && lower.length - pre.length >= 3) {
        const rest = lower.slice(pre.length);
        candidateRoots.push(rest);
        for (const suf of suffixes) {
          if (rest.endsWith(suf) && rest.length - suf.length >= 3) {
            candidateRoots.push(rest.slice(0, -suf.length));
          }
        }
        // Nasal assimilation roots (mem- -> p, men- -> t, meny- -> s, meng- -> k)
        if (pre === "mem") candidateRoots.push("p" + rest);
        if (pre === "men") candidateRoots.push("t" + rest);
        if (pre === "meny") candidateRoots.push("s" + rest);
        if (pre === "meng") candidateRoots.push("k" + rest);
      }
    }

    for (const cand of candidateRoots) {
      const found = exact.get(cand);
      if (found) return found;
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
  const { exact, maxPhraseWords } = vocabLookup.value;
  const isWordToken = (t: string) => /^[\p{L}\p{N}]/u.test(t);

  const result: RenderPiece[] = [];
  let foundFirst = false;

  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];

    // 1. Greedy longest multi-word phrase match from dictionary (2..maxPhraseWords words separated only by whitespace)
    if (maxPhraseWords > 1 && isWordToken(tok) && matchesTargetScript(tok)) {
      let matchedPhrase: { endIdx: number; text: string; word: DictionaryWord } | null = null;
      const wordIndices: number[] = [i];
      let scan = i;

      while (wordIndices.length < maxPhraseWords) {
        const sep = rawTokens[scan + 1];
        const nextTok = rawTokens[scan + 2];
        if (!sep || !nextTok || !/^\s+$/.test(sep) || !isWordToken(nextTok) || !matchesTargetScript(nextTok)) {
          break;
        }
        wordIndices.push(scan + 2);
        scan += 2;
      }

      for (let len = wordIndices.length; len >= 2; len--) {
        const endIdx = wordIndices[len - 1];
        const candidateLower = wordIndices
          .slice(0, len)
          .map((idx) => rawTokens[idx].toLowerCase())
          .join(" ");
        const found = exact.get(candidateLower);
        if (found && isWordHintAllowed(found)) {
          matchedPhrase = {
            endIdx,
            text: rawTokens.slice(i, endIdx + 1).join(""),
            word: found,
          };
          break;
        }
      }

      if (matchedPhrase) {
        const isFirstHintable = !foundFirst;
        if (isFirstHintable) foundFirst = true;
        result.push({
          key: `phr_${i}_${matchedPhrase.text}`,
          text: matchedPhrase.text,
          word: matchedPhrase.word,
          hintable: true,
          isFirstHintable,
        });
        i = matchedPhrase.endIdx;
        continue;
      }
    }

    // 2. Single-word dictionary match
    const matched = lookupWord(tok);
    const hintable = Boolean(matched && isWordHintAllowed(matched));
    const isFirstHintable = hintable && !foundFirst;
    if (isFirstHintable) foundFirst = true;

    result.push({
      key: `tok_${i}_${tok}`,
      text: tok,
      word: matched || undefined,
      hintable,
      isFirstHintable,
    });
  }

  return result;
});

function updatePopoverPlacement(el: HTMLElement | null) {
  if (!el || typeof window === "undefined") {
    openBelow.value = false;
    popAlign.value = "center";
    return;
  }
  const rect = el.getBoundingClientRect();
  let containerTop = 0;
  let containerLeft = 0;
  let containerRight = window.innerWidth;

  // Respect nearest scrollable ancestor (e.g. AI chat message scroll area)
  let parent: HTMLElement | null = el.parentElement;
  while (parent && parent !== document.body) {
    const style = window.getComputedStyle(parent);
    if (/(auto|scroll|hidden)/.test(style.overflowY) || /(auto|scroll|hidden)/.test(style.overflowX)) {
      const pRect = parent.getBoundingClientRect();
      containerTop = Math.max(containerTop, pRect.top);
      containerLeft = Math.max(containerLeft, pRect.left);
      containerRight = Math.min(containerRight, pRect.right);
      break;
    }
    parent = parent.parentElement;
  }

  openBelow.value = rect.top - containerTop < 82;
  const leftSpace = rect.left + rect.width / 2 - containerLeft;
  const rightSpace = containerRight - (rect.left + rect.width / 2);
  if (leftSpace < 120 && rightSpace >= leftSpace) {
    popAlign.value = "left";
  } else if (rightSpace < 120 && leftSpace > rightSpace) {
    popAlign.value = "right";
  } else {
    popAlign.value = "center";
  }
}

function openHint(key: string, word: DictionaryWord, el: HTMLElement | null = null) {
  updatePopoverPlacement(el);
  openKey.value = key;
  emit("hint-opened", {
    wordId: word.id,
    isTarget: props.mode === "target-word",
  });
}

function onPointerEnter(e: PointerEvent, key: string, word: DictionaryWord) {
  if (e.pointerType !== "mouse") return;
  if (!pinnedKey.value) {
    openHint(key, word, e.currentTarget as HTMLElement | null);
  }
}

function onPointerLeave(e: PointerEvent, key: string) {
  if (e.pointerType !== "mouse") return;
  if (pinnedKey.value !== key && openKey.value === key) {
    openKey.value = null;
  }
}

function onToggleClick(e: Event, key: string, word: DictionaryWord) {
  if (pinnedKey.value === key) {
    pinnedKey.value = null;
    openKey.value = null;
  } else {
    pinnedKey.value = key;
    openHint(key, word, e.currentTarget as HTMLElement | null);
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
        @click.stop="onToggleClick($event, piece.key, piece.word)"
        @keydown.enter.stop.prevent="onToggleClick($event, piece.key, piece.word)"
        @keydown.space.stop.prevent="onToggleClick($event, piece.key, piece.word)"
      >
        <span class="hint-word-label">{{ piece.text }}</span>

        <transition name="hint-pop">
          <span
            v-if="openKey === piece.key"
            class="word-hint-popover"
            :class="[`align-${popAlign}`, { 'is-below': openBelow }]"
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

.word-hint-popover.is-below {
  bottom: auto;
  top: calc(100% + 9px);
}

.word-hint-popover.align-left {
  left: 0;
  transform: none;
}

.word-hint-popover.align-right {
  left: auto;
  right: 0;
  transform: none;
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

.word-hint-popover.is-below::after {
  top: auto;
  bottom: 100%;
  border-width: 0 6px 6px 6px;
  border-color: transparent transparent var(--primary) transparent;
}

.word-hint-popover.align-left::after {
  left: 18px;
  transform: none;
}

.word-hint-popover.align-right::after {
  left: auto;
  right: 18px;
  transform: none;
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
