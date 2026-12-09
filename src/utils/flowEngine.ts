import type { DictionaryWord, Exercise } from "./types";

export type FlowItemKind =
  | "word_recognize" // Tier 1: target -> native (4 options + audio, gentle introduction)
  | "word_recall" // Tier 2: native -> target (4 options, active retrieval)
  | "word_listen" // Tier 2: audio -> native (4 options, listening retrieval)
  | "word_cloze" // Tier 3-4: fill 1 (or 2 known/active) target word(s) directly inside a real sentence
  | "word_type" // Tier 3 fallback: native -> type isolated target word
  | "lesson_exercise"; // Tier 1 (choice) / Tier 3 (phrase build) / Tier 5 (type)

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
}

export interface ClozePayload {
  fullSentence: string;
  translation: string;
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

  // 1. Exact phrase / word match with Unicode letter boundaries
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

  // 2. Cyrillic inflection stem fallback (e.g., "книга" matching "книгу", "работать" matching "работаю")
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
 * in the same sentence if that 2nd word is currently being studied or already learned
 * (and allowSecondBlank is true).
 */
function buildClozePayload(
  primaryWord: DictionaryWord,
  allVocabulary: DictionaryWord[],
  lessonWordSet: Set<number>,
  getMemoryLevel: (wordId: number) => number,
  allowSecondBlank: boolean,
): ClozePayload | null {
  const examples = primaryWord.examples || [];
  if (examples.length === 0) return null;

  // Prefer multi-word sentences (3-8 words) that actually contain primaryWord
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

  // Optionally add a 2nd blank for another word in this sentence that is currently in-lesson or already studied
  if (allowSecondBlank) {
    const candidates = allVocabulary.filter((w) => {
      if (w.id === primaryWord.id) return false;
      const base = cleanBaseWord(w.word);
      if (base.length < 3 || base.includes(" ")) return false;
      return lessonWordSet.has(w.id) || getMemoryLevel(w.id) >= 1;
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

  const segments: ClozeSegment[] = [];
  let cursor = 0;
  spans.forEach((sp, idx) => {
    if (sp.start > cursor) {
      segments.push({
        type: "text",
        text: chosen.ex.sentence.slice(cursor, sp.start),
      });
    }
    segments.push({
      type: "blank",
      text: sp.surface,
      blankIndex: idx,
      wordId: sp.wordId,
      acceptedAnswers: sp.acceptedAnswers,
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
    translation: chosen.ex.translation,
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
  const targetVal = target[field].trim().toLowerCase();
  const sameCategory = shuffle(
    pool.filter(
      (w) =>
        w.id !== target.id &&
        w.category === target.category &&
        w[field].trim().toLowerCase() !== targetVal,
    ),
  );
  const others = shuffle(
    pool.filter(
      (w) =>
        w.id !== target.id &&
        w.category !== target.category &&
        w[field].trim().toLowerCase() !== targetVal,
    ),
  );

  const chosen: string[] = [];
  const seen = new Set<string>([targetVal]);
  for (const w of [...sameCategory, ...others]) {
    const val = w[field].trim();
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
  lessonWordSet: Set<number>,
  getMemoryLevel: (wordId: number) => number,
  seq: number,
  forceSecondBlank?: boolean,
): FlowItem {
  const uid = `${kind}_${word.id}_${seq}_${Math.random().toString(36).slice(2, 6)}`;

  if (kind === "word_cloze") {
    const allowSecond =
      typeof forceSecondBlank === "boolean"
        ? forceSecondBlank
        : getMemoryLevel(word.id) >= 2;
    const cloze = buildClozePayload(word, pool, lessonWordSet, getMemoryLevel, allowSecond);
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

  if (kind === "word_type") {
    return {
      uid,
      kind,
      source,
      word,
      correctOption: word.word,
    };
  }

  const field = kind === "word_recall" ? "word" : "translation";
  const distractors = pickDistractors(word, pool, field, 3);
  const correctOption = word[field];
  return {
    uid,
    kind,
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
  seq: number,
): FlowItem {
  const hasOptions = Boolean(ex.options && ex.options.length >= 2);
  const stage2Sentence = extractPrimaryStage2(ex);
  const hasStage2 = Boolean(ex.stage2Answer && ex.stage2Question);
  const buildTokens = hasStage2 ? makeBuildTokens(stage2Sentence, pool, lessonWordSet) : null;

  let mode: LessonExerciseMode = preferredMode;
  if (mode === "choice" && !hasOptions) {
    mode = buildTokens ? "build" : "type";
  } else if (mode === "build" && !buildTokens) {
    mode = hasStage2 && tokenizeSentence(stage2Sentence).length <= 2 ? "type" : hasOptions ? "choice" : "type";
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
 * Nudges an upcoming queue item 1 tier UP when the user is cruising (risk of boredom)
 * or 1 tier DOWN when the user is struggling (risk of frustration).
 * Returns null if the item should stay unchanged (e.g. brand-new first encounter).
 */
export function adaptFlowItem(
  item: FlowItem,
  direction: "up" | "down",
  ctx: FlowAdaptContext,
): FlowItem | null {
  const lessonWordSet = new Set(ctx.lessonWordIds);
  const seq = Math.floor(Math.random() * 10000);

  if (item.word) {
    const lvl = ctx.getMemoryLevel(item.word.id);

    if (direction === "up") {
      // Never blind-test a brand-new unseen word before its first introduction
      if (item.source === "new" && lvl === 0) return null;

      if (item.kind === "word_recognize") {
        const nextKind = lvl >= 1 ? "word_listen" : "word_recall";
        const upgraded = makeWordItem(
          item.word,
          nextKind,
          item.source,
          ctx.allVocabulary,
          lessonWordSet,
          ctx.getMemoryLevel,
          seq,
        );
        return { ...upgraded, adapted: "up" };
      }

      if (item.kind === "word_recall" || item.kind === "word_listen") {
        const upgraded = makeWordItem(
          item.word,
          "word_cloze",
          item.source,
          ctx.allVocabulary,
          lessonWordSet,
          ctx.getMemoryLevel,
          seq,
          lvl >= 1,
        );
        return { ...upgraded, adapted: "up" };
      }

      if (item.kind === "word_cloze" && item.cloze && item.cloze.blankCount === 1) {
        const upgradedCloze = buildClozePayload(
          item.word,
          ctx.allVocabulary,
          lessonWordSet,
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
        lessonWordSet,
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
        lessonWordSet,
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
        lessonWordSet,
        ctx.getMemoryLevel,
        seq,
      );
      return { ...softer, adapted: "down" };
    }

    return null;
  }

  if (item.kind === "lesson_exercise" && item.exercise) {
    const mode = item.exerciseMode || "choice";
    if (direction === "up") {
      if (mode === "choice") {
        const next = makeLessonExerciseItem(
          item.exercise,
          "build",
          item.source,
          ctx.allVocabulary,
          lessonWordSet,
          seq,
        );
        if (next.exerciseMode !== "choice") return { ...next, adapted: "up" };
      } else if (mode === "build") {
        // Only escalate to full typing for concise phrases (<= 4 words) to avoid tedious typing
        const tokenLen = tokenizeSentence(extractPrimaryStage2(item.exercise)).length;
        if (tokenLen <= 4 && item.exercise.stage2Answer) {
          const next = makeLessonExerciseItem(
            item.exercise,
            "type",
            item.source,
            ctx.allVocabulary,
            lessonWordSet,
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
        seq,
      );
      return { ...next, adapted: "down" };
    }
  }

  return null;
}

/**
 * Creates a scaffolded retry item 2-3 steps later after a mistake:
 * - 2-blank cloze -> 1-blank cloze focused on the missed word
 * - 1-blank cloze / word_type -> word_recall (4 options) on 1st retry to reinforce form without wall
 * - lesson_exercise type/build -> steps down 1 tier so the learner regains momentum
 */
export function createRetryItem(
  item: FlowItem,
  ctx: FlowAdaptContext,
  retryNum: number,
  missedWordId?: number,
): FlowItem {
  const lessonWordSet = new Set(ctx.lessonWordIds);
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
          lessonWordSet,
          ctx.getMemoryLevel,
          seq,
          false,
        );
        return { ...singleCloze, adapted: "down" };
      }
    }
    if (item.word) {
      // Gentle recall scaffold so they see & lock in the spelling cleanly
      const recall = makeWordItem(
        item.word,
        "word_recall",
        "retry",
        ctx.allVocabulary,
        lessonWordSet,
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
        lessonWordSet,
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
 * Builds a balanced 3-4 minute interleaved micro-session (~11-15 steps) right in the Flow Channel:
 * - Limits new vocabulary to 4 items per session (Baddeley working memory capacity)
 * - Pairs each new word with a gentle recognition step + an active recall/cloze/listening step
 *   4-5 steps later (Roediger & Karpicke expanding retrieval)
 * - Uses contextual 1-or-2-blank sentence cloze + interactive Word-Bank phrase building
 *   to hit the engaging sweet spot between "too easy" (only 4-option clicks) and "too hard" (blank typing)
 * - Automatically mixes in 2-3 due SRS review words from previous lessons (interleaving)
 */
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
  const lessonWords = lessonWordIds
    .map((id) => byId.get(id))
    .filter((w): w is DictionaryWord => Boolean(w));
  const lessonWordSet = new Set(lessonWordIds);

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

  // 3. Pick 3 contextual exercises from the lesson (prefer uncompleted first)
  const supportedExercises = lessonExercises.filter(
    (e) =>
      e.type === "multipleChoice" ||
      e.type === "translation" ||
      e.type === "fillBlank" ||
      e.type === "twoStage",
  );
  const uncompletedEx = supportedExercises.filter(
    (e) => !completedExerciseIds.includes(e.id),
  );
  const completedEx = shuffle(
    supportedExercises.filter((e) => completedExerciseIds.includes(e.id)),
  );
  const targetExCount =
    focusWords.length === 0 ? Math.min(6, supportedExercises.length) : maxLessonExercises;
  const pickedExercises = [...uncompletedEx, ...completedEx].slice(0, targetExCount);

  // 4. Construct Wave 1 & Wave 2 (delayed reinforcement)
  const wave1: FlowItem[] = [];
  const wave2: FlowItem[] = [];

  focusWords.forEach((word, idx) => {
    const lvl = getMemoryLevel(word.id);
    if (lvl === 0) {
      // New word: gentle recognition first, then cloze / recall / listening 4-5 steps later
      wave1.push(
        makeWordItem(word, "word_recognize", "new", allVocabulary, lessonWordSet, getMemoryLevel, ++seq),
      );
      const secondKind: Exclude<FlowItemKind, "lesson_exercise"> =
        idx % 3 === 0 ? "word_cloze" : idx % 3 === 1 ? "word_recall" : "word_listen";
      wave2.push(
        makeWordItem(word, secondKind, "reinforce", allVocabulary, lessonWordSet, getMemoryLevel, ++seq),
      );
    } else if (lvl === 1) {
      // Short-term: active recall first, then contextual 1-blank cloze in a sentence
      wave1.push(
        makeWordItem(word, "word_recall", "reinforce", allVocabulary, lessonWordSet, getMemoryLevel, ++seq),
      );
      wave2.push(
        makeWordItem(word, "word_cloze", "reinforce", allVocabulary, lessonWordSet, getMemoryLevel, ++seq, false),
      );
    } else if (lvl === 2) {
      wave1.push(
        makeWordItem(
          word,
          idx % 2 === 0 ? "word_cloze" : "word_listen",
          "review",
          allVocabulary,
          lessonWordSet,
          getMemoryLevel,
          ++seq,
        ),
      );
    } else {
      // Medium / long-term: contextual 1-2 blank cloze or listening
      wave1.push(
        makeWordItem(
          word,
          idx % 3 === 2 ? "word_listen" : "word_cloze",
          "review",
          allVocabulary,
          lessonWordSet,
          getMemoryLevel,
          ++seq,
        ),
      );
    }
  });

  const reviewItems: FlowItem[] = reviewCandidates.map((word, idx) => {
    const lvl = getMemoryLevel(word.id);
    const kind: Exclude<FlowItemKind, "lesson_exercise"> =
      lvl <= 1
        ? "word_recognize"
        : lvl === 2
          ? idx % 2 === 0
            ? "word_cloze"
            : "word_listen"
          : idx % 3 === 2
            ? "word_listen"
            : "word_cloze";
    return makeWordItem(word, kind, "review", allVocabulary, lessonWordSet, getMemoryLevel, ++seq);
  });

  // Balance lesson exercises between gentle choice (warm-up) and engaging phrase builder (sweet spot)
  const exerciseItems: FlowItem[] = pickedExercises.map((ex, idx) => {
    const alreadyDone = completedExerciseIds.includes(ex.id);
    const preferredMode: LessonExerciseMode =
      idx === 0 && !alreadyDone ? "choice" : "build";
    return makeLessonExerciseItem(
      ex,
      preferredMode,
      "lesson_phrase",
      allVocabulary,
      lessonWordSet,
      ++seq,
    );
  });

  // 5. Interleave wave1 + reviewItems + earlyExercises, then wave2 + lateExercises
  const firstExSplit = Math.ceil(exerciseItems.length / 2);
  const earlyExercises = exerciseItems.slice(0, firstExSplit);
  const lateExercises = exerciseItems.slice(firstExSplit);

  const firstHalf: FlowItem[] = [];
  const maxLen1 = Math.max(wave1.length, reviewItems.length, earlyExercises.length);
  for (let i = 0; i < maxLen1; i++) {
    if (wave1[i]) firstHalf.push(wave1[i]);
    if (reviewItems[i]) firstHalf.push(reviewItems[i]);
    if (earlyExercises[i]) firstHalf.push(earlyExercises[i]);
  }

  const secondHalf: FlowItem[] = [];
  const maxLen2 = Math.max(wave2.length, lateExercises.length);
  for (let i = 0; i < maxLen2; i++) {
    if (wave2[i]) secondHalf.push(wave2[i]);
    if (lateExercises[i]) secondHalf.push(lateExercises[i]);
  }

  return [...firstHalf, ...secondHalf];
}
