import type { DictionaryWord, Exercise } from "./types";
import { cleanFlowTranslation, extractRegisterNote } from "./flowText";

export type FlowItemKind =
  | "word_intro" // Stage 0 (Meet): 2-second micro-card introducing a brand-new word (no blind quiz)
  | "word_recognize" // Stage 1 (Read): target -> native (4 options + audio + dashed hint)
  | "word_listen" // Stage 2 (Listen): audio -> native (4 options)
  | "word_recall" // Stage 2 (Active pick): native -> target (4 options)
  | "word_cloze" // Stage 4 (Write in context): fill 1 (lvl>=2) or 2 (both lvl>=2) words in sentence
  | "word_type" // Stage 4 fallback: native -> type isolated target word (only when lvl>=2)
  | "lesson_exercise"; // Stage 1 (choice) -> Stage 3 (build phrase) -> Stage 4 (type phrase)

export type LessonExerciseMode = "choice" | "build" | "type";

export type FlowZone = "support" | "balanced" | "challenge";

export type FlowSourceTag =
  | "new" // first encounter in short-term memory
  | "reinforce" // second encounter in same session (expanding retrieval)
  | "review" // spaced repetition from previous lessons / due queue
  | "lesson_phrase" // grammar / phrase exercise of current lesson
  | "retry"; // re-inserted 2-3 steps later after a mistake

export interface ClozeSegment {
  type: "text" | "blank";
  text: string; // literal text OR expected surface form for blank
  blankIndex?: number;
  wordId?: number;
  acceptedAnswers?: string[]; // surface form + base lemma
  registerNote?: string; // e.g. "неформально", "включая собеседника"
}

export interface ClozePayload {
  fullSentence: string;
  translation: string;
  registerHint?: string;
  segments: ClozeSegment[];
  blankCount: number;
  blankWordIds: number[];
}

export interface FlowItem {
  uid: string;
  kind: FlowItemKind;
  source: FlowSourceTag;
  word?: DictionaryWord;
  options?: string[];
  correctOption?: string;
  cloze?: ClozePayload;
  exercise?: Exercise;
  exerciseMode?: LessonExerciseMode;
  buildTokens?: string[];
  buildTargetSentence?: string;
  adapted?: "up" | "down";
}

export interface FlowAdaptContext {
  allVocabulary: DictionaryWord[];
  lessonWordIds: number[];
  getMemoryLevel: (wordId: number) => number;
}

export interface BuildFlowSessionOptions {
  lessonId: number;
  lessonWordIds: number[];
  allVocabulary: DictionaryWord[];
  lessonExercises: Exercise[];
  dueWordIds: number[];
  completedExerciseIds: number[];
  getMemoryLevel: (wordId: number) => number;
  maxNewWords?: number;
  maxReviewWords?: number;
  maxLessonExercises?: number;
}

const EXERCISE_MODE_RANK: Record<LessonExerciseMode, number> = {
  choice: 0,
  build: 1,
  type: 2,
};

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function cleanBaseWord(raw: string): string {
  return raw.split(/[/,(]/)[0].trim();
}

function cleanVariants(raw: string): string[] {
  return raw
    .split(/[/,]/)
    .map((s) => s.replace(/\([^)]*\)/g, "").trim().toLowerCase())
    .filter((s) => s.length >= 2);
}

export function extractPrimaryStage2(ex: Exercise): string {
  const raw =
    ex.stage2Answer ||
    (Array.isArray(ex.correctAnswer) ? ex.correctAnswer[0] : ex.correctAnswer) ||
    "";
  return raw.split("|")[0].trim();
}

export function tokenizeSentence(sentence: string): string[] {
  return sentence
    .trim()
    .split(/\s+/)
    .map((tok) => tok.replace(/^[.,!?;:«»"()]+|[.,!?;:«»"()]+$/g, ""))
    .filter((tok) => tok.length > 0);
}

interface VocabIndex {
  exact: Map<string, DictionaryWord>;
  stems: Map<string, DictionaryWord>;
}

function buildVocabIndex(pool: DictionaryWord[]): VocabIndex {
  const exact = new Map<string, DictionaryWord>();
  const stems = new Map<string, DictionaryWord>();
  for (const w of pool) {
    for (const v of cleanVariants(w.word)) {
      if (!exact.has(v)) exact.set(v, w);
      if (/[а-яё]/i.test(v) && !v.includes(" ") && v.length >= 4) {
        const stemLen = v.length >= 6 ? v.length - 2 : v.length - 1;
        const stem = v.slice(0, stemLen);
        if (!stems.has(stem)) stems.set(stem, w);
      }
    }
  }
  return { exact, stems };
}

function lookupTokenInIndex(token: string, index: VocabIndex): DictionaryWord | null {
  const lower = token.toLowerCase();
  if (lower.length < 2) return null;
  const direct = index.exact.get(lower);
  if (direct) return direct;

  if (/[а-яё]/i.test(lower) && lower.length >= 4) {
    for (let trim = 1; trim <= 3; trim++) {
      if (lower.length - trim < 3) break;
      const prefix = lower.slice(0, lower.length - trim);
      const found = index.stems.get(prefix);
      if (found) return found;
    }
  }
  return null;
}

export interface SentenceMastery {
  matchedCount: number;
  minLevel: number;
  knownRatio: number;
}

/**
 * Measures how well the learner already knows the vocabulary inside a target phrase.
 * Prevents asking the learner to build or write sentences containing unseen words.
 */
export function measureSentenceMastery(
  sentence: string,
  allVocabulary: DictionaryWord[],
  getMemoryLevel: (wordId: number) => number,
  index?: VocabIndex,
): SentenceMastery {
  const idx = index || buildVocabIndex(allVocabulary);
  const tokens = tokenizeSentence(sentence);
  const levels: number[] = [];

  for (const tok of tokens) {
    const matched = lookupTokenInIndex(tok, idx);
    if (matched) {
      levels.push(getMemoryLevel(matched.id));
    }
  }

  if (levels.length === 0) {
    return { matchedCount: 0, minLevel: 0, knownRatio: 0 };
  }

  const minLevel = Math.min(...levels);
  const knownCount = levels.filter((l) => l >= 1).length;
  return {
    matchedCount: levels.length,
    minLevel,
    knownRatio: knownCount / levels.length,
  };
}

/**
 * Enforces the natural language-acquisition ladder:
 *   Read (choice) -> Listen -> Build phrase (tiles) -> Write (type)
 * - Unseen words present (minLevel === 0) => strictly "choice" (reading with dashed hints)
 * - All words seen at least once (minLevel 1..2) => up to "build" (word-bank assembly)
 * - All words solidly retained (minLevel >= 3) => up to "type" (written recall)
 */
export function maxAllowedExerciseMode(
  ex: Exercise,
  allVocabulary: DictionaryWord[],
  getMemoryLevel: (wordId: number) => number,
  index?: VocabIndex,
): LessonExerciseMode {
  const sentence = extractPrimaryStage2(ex);
  const mastery = measureSentenceMastery(sentence, allVocabulary, getMemoryLevel, index);
  if (mastery.matchedCount === 0 || mastery.minLevel === 0) {
    return "choice";
  }
  if (mastery.minLevel < 3) {
    return "build";
  }
  return "type";
}

function makeBuildTokens(
  sentence: string,
  pool: DictionaryWord[],
  lessonWordSet: Set<number>,
): string[] | null {
  const targetTokens = tokenizeSentence(sentence);
  if (targetTokens.length < 2 || targetTokens.length > 8) return null;

  const targetLower = new Set(targetTokens.map((t) => t.toLowerCase()));
  const lessonCandidates = shuffle(pool.filter((w) => lessonWordSet.has(w.id)));
  const otherCandidates = shuffle(pool.filter((w) => !lessonWordSet.has(w.id)));

  const distractors: string[] = [];
  const used = new Set(targetLower);
  const desiredDistractors = targetTokens.length <= 3 ? 3 : 2;

  for (const w of [...lessonCandidates, ...otherCandidates]) {
    const base = cleanBaseWord(w.word);
    if (!base || base.includes(" ") || base.length < 2 || base.length > 14) continue;
    const norm = base.toLowerCase();
    if (used.has(norm)) continue;
    used.add(norm);
    distractors.push(base);
    if (distractors.length >= desiredDistractors) break;
  }

  return shuffle([...targetTokens, ...distractors]);
}

interface SpanMatch {
  start: number;
  end: number;
  surface: string;
  wordId: number;
  acceptedAnswers: string[];
}

/**
 * Finds the occurrence of a dictionary word inside a sentence.
 * Supports exact word boundaries (Indonesian & Russian) plus gentle Russian inflection stems.
 */
function findWordInSentence(sentence: string, word: DictionaryWord): SpanMatch | null {
  const base = cleanBaseWord(word.word);
  if (!base || base.length < 2) return null;

  const exactRe = new RegExp(
    `(?<![\\p{L}\\p{N}])(${escapeRegExp(base)})(?![\\p{L}\\p{N}])`,
    "iu",
  );
  const exact = exactRe.exec(sentence);
  if (exact && typeof exact.index === "number") {
    const surface = exact[1];
    const accepted = Array.from(new Set([surface, base]));
    return {
      start: exact.index,
      end: exact.index + surface.length,
      surface,
      wordId: word.id,
      acceptedAnswers: accepted,
    };
  }

  const isCyrillic = /[а-яё]/i.test(base);
  if (isCyrillic && !base.includes(" ") && base.length >= 4) {
    const stemLen = base.length >= 6 ? base.length - 2 : base.length - 1;
    const stem = base.slice(0, stemLen);
    const stemRe = new RegExp(
      `(?<![\\p{L}\\p{N}])(${escapeRegExp(stem)}[\\p{L}]{0,4})(?![\\p{L}\\p{N}])`,
      "iu",
    );
    const m = stemRe.exec(sentence);
    if (m && typeof m.index === "number") {
      const surface = m[1];
      return {
        start: m.index,
        end: m.index + surface.length,
        surface,
        wordId: word.id,
        acceptedAnswers: Array.from(new Set([surface, base])),
      };
    }
  }

  return null;
}

/**
 * Builds an inline cloze exercise from a word's example sentences.
 * Always blanks out the primary focus word, and optionally blanks a 2nd word
 * ONLY if that 2nd word is already past initial reading/listening (memoryLevel >= 2).
 */
function buildClozePayload(
  primaryWord: DictionaryWord,
  allVocabulary: DictionaryWord[],
  getMemoryLevel: (wordId: number) => number,
  allowSecondBlank: boolean,
): ClozePayload | null {
  const examples = primaryWord.examples || [];
  if (examples.length === 0) return null;

  const scored = examples
    .map((ex) => {
      const span = findWordInSentence(ex.sentence, primaryWord);
      const tokenCount = ex.sentence.trim().split(/\s+/).length;
      if (!span || tokenCount < 2) return null;
      const idealDist = Math.abs(tokenCount - 5);
      return { ex, span, score: 100 - idealDist * 8 };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) return null;

  const chosen = scored[0];
  const spans: SpanMatch[] = [chosen.span];

  // Strict readiness gate: a 2nd blank is ONLY allowed for words already at memoryLevel >= 2
  if (allowSecondBlank) {
    const candidates = allVocabulary.filter((w) => {
      if (w.id === primaryWord.id) return false;
      const base = cleanBaseWord(w.word);
      if (base.length < 3 || base.includes(" ")) return false;
      return getMemoryLevel(w.id) >= 2;
    });

    for (const other of shuffle(candidates)) {
      const match = findWordInSentence(chosen.ex.sentence, other);
      if (!match) continue;
      const overlaps = spans.some(
        (s) => !(match.end + 1 <= s.start || match.start >= s.end + 1),
      );
      if (!overlaps) {
        spans.push(match);
        break;
      }
    }
  }

  spans.sort((a, b) => a.start - b.start);

  const wordById = new Map(allVocabulary.map((w) => [w.id, w]));
  const cleanTr = cleanFlowTranslation(chosen.ex.translation);
  const notes: string[] = [];

  const segments: ClozeSegment[] = [];
  let cursor = 0;
  spans.forEach((sp, idx) => {
    if (sp.start > cursor) {
      segments.push({
        type: "text",
        text: chosen.ex.sentence.slice(cursor, sp.start),
      });
    }
    const wObj = wordById.get(sp.wordId);
    const note = wObj ? extractRegisterNote(wObj.translation) : null;
    if (
      note &&
      !cleanTr.toLowerCase().includes(note.toLowerCase()) &&
      !notes.includes(note)
    ) {
      notes.push(note);
    }
    segments.push({
      type: "blank",
      text: sp.surface,
      blankIndex: idx,
      wordId: sp.wordId,
      acceptedAnswers: sp.acceptedAnswers,
      registerNote: note || undefined,
    });
    cursor = sp.end;
  });

  if (cursor < chosen.ex.sentence.length) {
    segments.push({
      type: "text",
      text: chosen.ex.sentence.slice(cursor),
    });
  }

  return {
    fullSentence: chosen.ex.sentence,
    translation: cleanTr,
    registerHint: notes.length > 0 ? notes.join(" · ") : undefined,
    segments,
    blankCount: spans.length,
    blankWordIds: spans.map((s) => s.wordId),
  };
}

function pickDistractors(
  target: DictionaryWord,
  pool: DictionaryWord[],
  field: "word" | "translation",
  count = 3,
): string[] {
  const formatVal = (w: DictionaryWord) =>
    field === "translation" ? cleanFlowTranslation(w.translation) : w.word.trim();
  const targetVal = formatVal(target).toLowerCase();
  const sameCategory = shuffle(
    pool.filter(
      (w) =>
        w.id !== target.id &&
        w.category === target.category &&
        formatVal(w).toLowerCase() !== targetVal,
    ),
  );
  const others = shuffle(
    pool.filter(
      (w) =>
        w.id !== target.id &&
        w.category !== target.category &&
        formatVal(w).toLowerCase() !== targetVal,
    ),
  );

  const chosen: string[] = [];
  const seen = new Set<string>([targetVal]);
  for (const w of [...sameCategory, ...others]) {
    const val = formatVal(w);
    const norm = val.toLowerCase();
    if (!val || seen.has(norm)) continue;
    seen.add(norm);
    chosen.push(val);
    if (chosen.length >= count) break;
  }
  return chosen;
}

function makeWordItem(
  word: DictionaryWord,
  kind: Exclude<FlowItemKind, "lesson_exercise">,
  source: FlowSourceTag,
  pool: DictionaryWord[],
  getMemoryLevel: (wordId: number) => number,
  seq: number,
  forceSecondBlank?: boolean,
): FlowItem {
  const lvl = getMemoryLevel(word.id);
  // Hard guard: never ask for writing (cloze / type) before reading & listening (lvl >= 2)
  const safeKind: Exclude<FlowItemKind, "lesson_exercise"> =
    (kind === "word_cloze" || kind === "word_type") && lvl < 2 ? "word_recall" : kind;

  const uid = `${safeKind}_${word.id}_${seq}_${Math.random().toString(36).slice(2, 6)}`;

  if (safeKind === "word_intro") {
    return {
      uid,
      kind: "word_intro",
      source,
      word,
      correctOption: cleanFlowTranslation(word.translation),
    };
  }

  if (safeKind === "word_cloze") {
    const allowSecond =
      typeof forceSecondBlank === "boolean" ? forceSecondBlank : lvl >= 3;
    const cloze = buildClozePayload(word, pool, getMemoryLevel, allowSecond);
    if (cloze) {
      return {
        uid,
        kind: "word_cloze",
        source,
        word,
        cloze,
        correctOption: cloze.fullSentence,
      };
    }
    return {
      uid: `word_type_${word.id}_${seq}`,
      kind: "word_type",
      source,
      word,
      correctOption: word.word,
    };
  }

  if (safeKind === "word_type") {
    return {
      uid,
      kind: safeKind,
      source,
      word,
      correctOption: word.word,
    };
  }

  const field = safeKind === "word_recall" ? "word" : "translation";
  const distractors = pickDistractors(word, pool, field, 3);
  const correctOption =
    field === "translation" ? cleanFlowTranslation(word.translation) : word.word;
  return {
    uid,
    kind: safeKind,
    source,
    word,
    options: shuffle([correctOption, ...distractors]),
    correctOption,
  };
}

function makeLessonExerciseItem(
  ex: Exercise,
  preferredMode: LessonExerciseMode,
  source: FlowSourceTag,
  pool: DictionaryWord[],
  lessonWordSet: Set<number>,
  getMemoryLevel: (wordId: number) => number,
  seq: number,
  index?: VocabIndex,
): FlowItem {
  const hasOptions = Boolean(ex.options && ex.options.length >= 2);
  const stage2Sentence = extractPrimaryStage2(ex);
  const hasStage2 = Boolean(ex.stage2Answer && ex.stage2Question);

  // Clamp requested mode to what the learner's vocabulary mastery actually supports
  const maxMode = maxAllowedExerciseMode(ex, pool, getMemoryLevel, index);
  let mode: LessonExerciseMode =
    EXERCISE_MODE_RANK[preferredMode] <= EXERCISE_MODE_RANK[maxMode]
      ? preferredMode
      : maxMode;

  const buildTokens =
    mode === "build" && hasStage2 ? makeBuildTokens(stage2Sentence, pool, lessonWordSet) : null;

  if (mode === "choice" && !hasOptions) {
    mode = maxMode === "type" ? "type" : buildTokens ? "build" : "type";
  } else if (mode === "build" && !buildTokens) {
    mode = hasOptions ? "choice" : "type";
  } else if (mode === "type" && !hasStage2 && hasOptions) {
    mode = "choice";
  }

  return {
    uid: `ex_${ex.id}_${mode}_${seq}_${Math.random().toString(36).slice(2, 5)}`,
    kind: "lesson_exercise",
    source,
    exercise: ex,
    exerciseMode: mode,
    buildTokens: mode === "build" ? buildTokens || undefined : undefined,
    buildTargetSentence: mode === "build" || mode === "type" ? stage2Sentence : undefined,
  };
}

/**
 * Live Flow Channel Adapter (Csikszentmihalyi Flow / Wilson 85% Rule):
 * Nudges an upcoming queue item 1 tier UP or DOWN while strictly respecting
 * the Read -> Listen -> Build -> Write mastery ladder (never demanding blind writing
 * of words the learner hasn't learned yet).
 */
export function adaptFlowItem(
  item: FlowItem,
  direction: "up" | "down",
  ctx: FlowAdaptContext,
): FlowItem | null {
  const lessonWordSet = new Set(ctx.lessonWordIds);
  const seq = Math.floor(Math.random() * 10000);

  if (item.word) {
    // Never mutate an intro micro-card
    if (item.kind === "word_intro") return null;

    const lvl = ctx.getMemoryLevel(item.word.id);

    if (direction === "up") {
      // Never blind-test a brand-new unseen word before its first introduction
      if (item.source === "new" && lvl === 0) return null;

      if (item.kind === "word_recognize") {
        // Step up from Reading -> Listening (or Active Pick)
        const nextKind = lvl >= 1 ? "word_listen" : "word_recall";
        const upgraded = makeWordItem(
          item.word,
          nextKind,
          item.source,
          ctx.allVocabulary,
          ctx.getMemoryLevel,
          seq,
        );
        return { ...upgraded, adapted: "up" };
      }

      if (item.kind === "word_recall") {
        // Only step up to Writing (cloze) once the word has reached lvl >= 2!
        if (lvl >= 2) {
          const upgraded = makeWordItem(
            item.word,
            "word_cloze",
            item.source,
            ctx.allVocabulary,
            ctx.getMemoryLevel,
            seq,
            lvl >= 3,
          );
          return { ...upgraded, adapted: "up" };
        }
        // For lvl 0-1, step up to Listening instead of premature writing
        const upgraded = makeWordItem(
          item.word,
          "word_listen",
          item.source,
          ctx.allVocabulary,
          ctx.getMemoryLevel,
          seq,
        );
        return { ...upgraded, adapted: "up" };
      }

      if (item.kind === "word_listen") {
        if (lvl >= 2) {
          const upgraded = makeWordItem(
            item.word,
            "word_cloze",
            item.source,
            ctx.allVocabulary,
            ctx.getMemoryLevel,
            seq,
            lvl >= 3,
          );
          return { ...upgraded, adapted: "up" };
        }
        return null;
      }

      if (item.kind === "word_cloze" && item.cloze && item.cloze.blankCount === 1 && lvl >= 3) {
        const upgradedCloze = buildClozePayload(
          item.word,
          ctx.allVocabulary,
          ctx.getMemoryLevel,
          true,
        );
        if (upgradedCloze && upgradedCloze.blankCount >= 2) {
          return {
            ...item,
            uid: `${item.uid}_up`,
            cloze: upgradedCloze,
            correctOption: upgradedCloze.fullSentence,
            adapted: "up",
          };
        }
      }
      return null;
    }

    // direction === "down" (gentle scaffolding to restore confidence)
    if (item.kind === "word_cloze" && item.cloze && item.cloze.blankCount >= 2) {
      const softerCloze = buildClozePayload(
        item.word,
        ctx.allVocabulary,
        ctx.getMemoryLevel,
        false,
      );
      if (softerCloze) {
        return {
          ...item,
          uid: `${item.uid}_down`,
          cloze: softerCloze,
          correctOption: softerCloze.fullSentence,
          adapted: "down",
        };
      }
    }

    if (item.kind === "word_cloze" || item.kind === "word_type") {
      const softer = makeWordItem(
        item.word,
        "word_recall",
        item.source,
        ctx.allVocabulary,
        ctx.getMemoryLevel,
        seq,
      );
      return { ...softer, adapted: "down" };
    }

    if (item.kind === "word_listen") {
      const softer = makeWordItem(
        item.word,
        "word_recognize",
        item.source,
        ctx.allVocabulary,
        ctx.getMemoryLevel,
        seq,
      );
      return { ...softer, adapted: "down" };
    }

    return null;
  }

  if (item.kind === "lesson_exercise" && item.exercise) {
    const mode = item.exerciseMode || "choice";
    const maxMode = maxAllowedExerciseMode(item.exercise, ctx.allVocabulary, ctx.getMemoryLevel);

    if (direction === "up") {
      if (mode === "choice" && EXERCISE_MODE_RANK[maxMode] >= EXERCISE_MODE_RANK.build) {
        const next = makeLessonExerciseItem(
          item.exercise,
          "build",
          item.source,
          ctx.allVocabulary,
          lessonWordSet,
          ctx.getMemoryLevel,
          seq,
        );
        if (next.exerciseMode !== "choice") return { ...next, adapted: "up" };
      } else if (mode === "build" && maxMode === "type") {
        // Only escalate to full writing when ALL words are lvl >= 3 and phrase is concise (<= 4 words)
        const tokenLen = tokenizeSentence(extractPrimaryStage2(item.exercise)).length;
        if (tokenLen <= 4 && item.exercise.stage2Answer) {
          const next = makeLessonExerciseItem(
            item.exercise,
            "type",
            item.source,
            ctx.allVocabulary,
            lessonWordSet,
            ctx.getMemoryLevel,
            seq,
          );
          if (next.exerciseMode === "type") return { ...next, adapted: "up" };
        }
      }
      return null;
    }

    // direction === "down"
    if (mode === "type") {
      const next = makeLessonExerciseItem(
        item.exercise,
        "build",
        item.source,
        ctx.allVocabulary,
        lessonWordSet,
        ctx.getMemoryLevel,
        seq,
      );
      if (next.exerciseMode !== "type") return { ...next, adapted: "down" };
    }
    if (mode === "build" && item.exercise.options && item.exercise.options.length >= 2) {
      const next = makeLessonExerciseItem(
        item.exercise,
        "choice",
        item.source,
        ctx.allVocabulary,
        lessonWordSet,
        ctx.getMemoryLevel,
        seq,
      );
      return { ...next, adapted: "down" };
    }
  }

  return null;
}

/**
 * Creates a scaffolded retry item 2-3 steps later after a mistake.
 */
export function createRetryItem(
  item: FlowItem,
  ctx: FlowAdaptContext,
  retryNum: number,
  missedWordId?: number,
): FlowItem {
  const seq = 9000 + retryNum * 37;

  if (item.kind === "word_cloze" && item.cloze) {
    if (item.cloze.blankCount >= 2) {
      const focusWord =
        (missedWordId && ctx.allVocabulary.find((w) => w.id === missedWordId)) || item.word;
      if (focusWord) {
        const singleCloze = makeWordItem(
          focusWord,
          "word_cloze",
          "retry",
          ctx.allVocabulary,
          ctx.getMemoryLevel,
          seq,
          false,
        );
        return { ...singleCloze, adapted: "down" };
      }
    }
    if (item.word) {
      const recall = makeWordItem(
        item.word,
        "word_recall",
        "retry",
        ctx.allVocabulary,
        ctx.getMemoryLevel,
        seq,
      );
      return { ...recall, adapted: "down" };
    }
  }

  if (item.kind === "word_type" && item.word) {
    return {
      ...makeWordItem(
        item.word,
        "word_recall",
        "retry",
        ctx.allVocabulary,
        ctx.getMemoryLevel,
        seq,
      ),
      adapted: "down",
    };
  }

  if (item.kind === "lesson_exercise" && item.exercise) {
    const softened = adaptFlowItem(item, "down", ctx);
    if (softened) {
      return {
        ...softened,
        uid: `${item.uid}_retry_${retryNum}`,
        source: "retry",
      };
    }
  }

  return {
    ...item,
    uid: `${item.uid}_retry_${retryNum}`,
    source: "retry",
  };
}

/**
 * Builds a balanced 3-4 minute interleaved micro-session (~11-15 steps) strictly honoring
 * the natural acquisition sequence: Read -> Listen -> Build -> Write.
 */
function isExerciseWordsReady(
  ex: Exercise,
  introducedIds: Set<number>,
  getMemoryLevel: (wordId: number) => number,
  vocabIndex: VocabIndex,
  lessonWordSet: Set<number>,
  lessonKnownCount: number,
): boolean {
  const sentence = extractPrimaryStage2(ex);
  const tokens = tokenizeSentence(sentence);
  const lessonMatchedIds: number[] = [];

  for (const tok of tokens) {
    const matched = lookupTokenInIndex(tok, vocabIndex);
    if (matched && lessonWordSet.has(matched.id)) {
      lessonMatchedIds.push(matched.id);
    }
  }

  if (lessonMatchedIds.length === 0) {
    // Exercise relies on grammar or words outside this lesson: unlock once >= 3 lesson words are known/introduced
    return lessonKnownCount + introducedIds.size >= 3;
  }

  return lessonMatchedIds.every((id) => getMemoryLevel(id) >= 1 || introducedIds.has(id));
}

export function buildFlowSession(opts: BuildFlowSessionOptions): FlowItem[] {
  const {
    lessonWordIds,
    allVocabulary,
    lessonExercises,
    dueWordIds,
    completedExerciseIds,
    getMemoryLevel,
    maxNewWords = 4,
    maxReviewWords = 3,
    maxLessonExercises = 3,
  } = opts;

  const byId = new Map(allVocabulary.map((w) => [w.id, w]));
  const vocabIndex = buildVocabIndex(allVocabulary);
  const lessonWords = lessonWordIds
    .map((id) => byId.get(id))
    .filter((w): w is DictionaryWord => Boolean(w));
  const lessonWordSet = new Set(lessonWordIds);
  const lessonKnownCount = lessonWords.filter((w) => getMemoryLevel(w.id) >= 1).length;

  let seq = 0;

  // 1. Pick up to 4 focus words from current lesson
  const shortTerm = lessonWords.filter((w) => getMemoryLevel(w.id) === 1);
  const unseen = lessonWords.filter((w) => getMemoryLevel(w.id) === 0);
  const mediumTerm = lessonWords.filter((w) => {
    const l = getMemoryLevel(w.id);
    return l >= 2 && l <= 4;
  });
  const mastered = shuffle(lessonWords.filter((w) => getMemoryLevel(w.id) >= 5));

  const focusWords: DictionaryWord[] = [];
  for (const bucket of [shortTerm, unseen, mediumTerm, mastered]) {
    for (const w of bucket) {
      if (focusWords.length >= maxNewWords) break;
      if (!focusWords.some((x) => x.id === w.id)) {
        focusWords.push(w);
      }
    }
    if (focusWords.length >= maxNewWords) break;
  }

  // 2. Pick up to 3 due SRS review words
  const dueExternal = dueWordIds
    .filter((id) => !lessonWordSet.has(id))
    .map((id) => byId.get(id))
    .filter((w): w is DictionaryWord => Boolean(w));
  const dueInternal = dueWordIds
    .filter((id) => lessonWordSet.has(id) && !focusWords.some((f) => f.id === id))
    .map((id) => byId.get(id))
    .filter((w): w is DictionaryWord => Boolean(w));

  const reviewCandidates = [...dueExternal, ...dueInternal]
    .sort((a, b) => getMemoryLevel(a.id) - getMemoryLevel(b.id))
    .slice(0, maxReviewWords);

  // 3. Prepare supported lesson exercises (drawn dynamically ONLY once all their words are known/introduced!)
  const supportedExercises = lessonExercises.filter(
    (e) =>
      e.type === "multipleChoice" ||
      e.type === "translation" ||
      e.type === "fillBlank" ||
      e.type === "twoStage",
  );
  const orderedExercises = [
    ...supportedExercises.filter((e) => !completedExerciseIds.includes(e.id)),
    ...shuffle(supportedExercises.filter((e) => completedExerciseIds.includes(e.id))),
  ];
  const remainingUncompletedCount = supportedExercises.filter(
    (e) => !completedExerciseIds.includes(e.id),
  ).length;
  const targetExCount =
    focusWords.length === 0
      ? Math.min(6, supportedExercises.length)
      : unseen.length === 0 && remainingUncompletedCount > maxLessonExercises
        ? Math.min(5, remainingUncompletedCount)
        : maxLessonExercises;
  const usedExerciseIds = new Set<number>();
  let exercisesPickedCount = 0;

  // 4. Build interleaved flow honoring Meet (intro) -> Read -> Listen -> Build -> Write
  const newFocusWords = focusWords.filter((w) => getMemoryLevel(w.id) === 0);
  const existingFocusWords = focusWords.filter((w) => getMemoryLevel(w.id) > 0);

  const reviewQueue: FlowItem[] = reviewCandidates.map((word, idx) => {
    const lvl = getMemoryLevel(word.id);
    const kind: Exclude<FlowItemKind, "lesson_exercise"> =
      lvl <= 1
        ? idx % 2 === 0
          ? "word_recognize"
          : "word_listen"
        : lvl === 2
          ? idx % 2 === 0
            ? "word_recall"
            : "word_cloze"
          : idx % 3 === 2
            ? "word_listen"
            : "word_cloze";
    return makeWordItem(
      word,
      kind,
      "review",
      allVocabulary,
      getMemoryLevel,
      ++seq,
      lvl >= 3 ? undefined : false,
    );
  });

  const introducedSoFar = new Set<number>();
  let reviewCursor = 0;

  const pullReadyExercise = (): FlowItem | undefined => {
    if (exercisesPickedCount >= targetExCount) return undefined;
    const match = orderedExercises.find(
      (ex) =>
        !usedExerciseIds.has(ex.id) &&
        isExerciseWordsReady(
          ex,
          introducedSoFar,
          getMemoryLevel,
          vocabIndex,
          lessonWordSet,
          lessonKnownCount,
        ),
    );
    if (!match) return undefined;
    usedExerciseIds.add(match.id);
    exercisesPickedCount += 1;

    const alreadyDone = completedExerciseIds.includes(match.id);
    const maxMode = maxAllowedExerciseMode(match, allVocabulary, getMemoryLevel, vocabIndex);
    const preferredMode: LessonExerciseMode =
      exercisesPickedCount === 1 && !alreadyDone
        ? "choice"
        : maxMode === "type" && alreadyDone
          ? "type"
          : maxMode === "choice"
            ? "choice"
            : "build";
    return makeLessonExerciseItem(
      match,
      preferredMode,
      "lesson_phrase",
      allVocabulary,
      lessonWordSet,
      getMemoryLevel,
      ++seq,
      vocabIndex,
    );
  };

  const pullReviewOrReadyExercise = (): FlowItem | undefined => {
    if (reviewCursor < reviewQueue.length) {
      return reviewQueue[reviewCursor++];
    }
    return pullReadyExercise();
  };

  const timeline: FlowItem[] = [];
  const lateReinforce: FlowItem[] = [];

  // 4a. Brand-new words: introduce in gentle pairs (intro A, intro B -> check A, mix, check B)
  // Exercises are pulled ONLY if all words in the phrase are already known or introduced above!
  for (let i = 0; i < newFocusWords.length; i += 2) {
    const pair = newFocusWords.slice(i, i + 2);
    for (const w of pair) {
      timeline.push(makeWordItem(w, "word_intro", "new", allVocabulary, getMemoryLevel, ++seq));
      introducedSoFar.add(w.id);
    }
    pair.forEach((w, pIdx) => {
      timeline.push(
        makeWordItem(w, "word_recognize", "reinforce", allVocabulary, getMemoryLevel, ++seq),
      );
      if (pIdx === 0) {
        const filler = pullReviewOrReadyExercise();
        if (filler) timeline.push(filler);
      }
    });
    // Add expanding-retrieval listening/recall check later in the session for the pair anchor
    const anchor = pair[0];
    if (anchor) {
      lateReinforce.push(
        makeWordItem(
          anchor,
          i === 0 ? "word_listen" : "word_recall",
          "reinforce",
          allVocabulary,
          getMemoryLevel,
          ++seq,
        ),
      );
    }
  }

  // 4b. Already-seen focus words: follow Read -> Listen -> Recall -> Write
  existingFocusWords.forEach((word, idx) => {
    const lvl = getMemoryLevel(word.id);
    if (lvl === 1) {
      timeline.push(makeWordItem(word, "word_listen", "reinforce", allVocabulary, getMemoryLevel, ++seq));
      const filler = pullReviewOrReadyExercise();
      if (filler) timeline.push(filler);
      lateReinforce.push(
        makeWordItem(word, "word_recall", "reinforce", allVocabulary, getMemoryLevel, ++seq),
      );
    } else if (lvl === 2) {
      timeline.push(
        makeWordItem(
          word,
          idx % 2 === 0 ? "word_cloze" : "word_listen",
          "review",
          allVocabulary,
          getMemoryLevel,
          ++seq,
          false,
        ),
      );
      const filler = pullReviewOrReadyExercise();
      if (filler) timeline.push(filler);
    } else {
      timeline.push(
        makeWordItem(
          word,
          idx % 3 === 2 ? "word_listen" : "word_cloze",
          "review",
          allVocabulary,
          getMemoryLevel,
          ++seq,
        ),
      );
      const filler = pullReviewOrReadyExercise();
      if (filler) timeline.push(filler);
    }
  });

  // 4c. Append any remaining reviews & strictly-ready exercises interleaved with late reinforcement
  const tailFillers: FlowItem[] = [];
  while (reviewCursor < reviewQueue.length) {
    tailFillers.push(reviewQueue[reviewCursor++]);
  }
  while (exercisesPickedCount < targetExCount) {
    const readyEx = pullReadyExercise();
    if (!readyEx) break;
    tailFillers.push(readyEx);
  }

  // If no exercises were ready yet (very first steps of a new topic), add 1 extra listening step
  // on the 2nd new word so the session still feels lively and complete
  if (exercisesPickedCount === 0 && newFocusWords.length >= 2) {
    lateReinforce.push(
      makeWordItem(
        newFocusWords[1],
        "word_listen",
        "reinforce",
        allVocabulary,
        getMemoryLevel,
        ++seq,
      ),
    );
  }

  const maxTail = Math.max(lateReinforce.length, tailFillers.length);
  for (let i = 0; i < maxTail; i++) {
    if (tailFillers[i]) timeline.push(tailFillers[i]);
    if (lateReinforce[i]) timeline.push(lateReinforce[i]);
  }

  return timeline;
}
