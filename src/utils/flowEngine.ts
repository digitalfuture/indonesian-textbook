import type { DictionaryWord, Exercise } from "./types";

export type FlowItemKind =
  | "word_recognize" // target -> native (4 options, gentle introduction)
  | "word_recall" // native -> target (4 options, active retrieval)
  | "word_listen" // audio -> native (4 options, listening retrieval)
  | "word_cloze" // fill 1 (or 2 known/active) target word(s) directly inside a real sentence
  | "word_type" // fallback: native -> type isolated target word
  | "lesson_exercise"; // contextual grammar/phrase exercise from lesson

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
 * (and the primary word is already past first-time intro, level >= 2).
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
      // Ensure no overlap and not immediately glued to primary span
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
): FlowItem {
  const uid = `${kind}_${word.id}_${seq}_${Math.random().toString(36).slice(2, 6)}`;

  if (kind === "word_cloze") {
    const allowSecond = getMemoryLevel(word.id) >= 2;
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
    // Fallback if word has no multi-word example containing it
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

/**
 * Builds a scientifically paced 3-4 minute interleaved micro-session (~11-15 steps):
 * - Limits new vocabulary to 4 items per session (Baddeley working memory capacity)
 * - Pairs each new word with a gentle recognition step + an active recall/cloze/listening step
 *   4-5 steps later (Roediger & Karpicke expanding retrieval)
 * - Uses contextual sentence cloze (1 blank for new/short-term, up to 2 blanks with known words
 *   for medium/long-term) instead of tedious full-sentence typing
 * - Automatically mixes in 2-3 due SRS review words from previous lessons (interleaving)
 * - Interleaves 3 lesson grammar/phrase exercises from exercises.ts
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
      // Short-term: active recall first, then contextual cloze in a sentence
      wave1.push(
        makeWordItem(word, "word_recall", "reinforce", allVocabulary, lessonWordSet, getMemoryLevel, ++seq),
      );
      wave2.push(
        makeWordItem(word, "word_cloze", "reinforce", allVocabulary, lessonWordSet, getMemoryLevel, ++seq),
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

  const exerciseItems: FlowItem[] = pickedExercises.map((ex) => ({
    uid: `ex_${ex.id}_${++seq}`,
    kind: "lesson_exercise",
    source: "lesson_phrase",
    exercise: ex,
  }));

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
