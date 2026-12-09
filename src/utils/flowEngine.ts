import type { DictionaryWord, Exercise } from "./types";

export type FlowItemKind =
  | "word_recognize" // target -> native (4 options, gentle introduction)
  | "word_recall" // native -> target (4 options, active retrieval)
  | "word_listen" // audio -> native (4 options, listening retrieval)
  | "word_type" // native -> type target word (productive recall)
  | "lesson_exercise"; // contextual grammar/phrase exercise from lesson

export type FlowSourceTag =
  | "new" // first encounter in short-term memory
  | "reinforce" // second encounter in same session (expanding retrieval)
  | "review" // spaced repetition from previous lessons / due queue
  | "lesson_phrase" // grammar / phrase exercise of current lesson
  | "retry"; // re-inserted 2-3 steps later after a mistake

export interface FlowItem {
  uid: string;
  kind: FlowItemKind;
  source: FlowSourceTag;
  word?: DictionaryWord;
  options?: string[];
  correctOption?: string;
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
  seq: number,
): FlowItem {
  const uid = `${kind}_${word.id}_${seq}_${Math.random().toString(36).slice(2, 6)}`;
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
 * - Pairs each new word with a gentle recognition step + an active recall/listening step
 *   4-5 steps later (Roediger & Karpicke expanding retrieval)
 * - Automatically mixes in 2-3 due SRS review words from previous lessons (interleaving)
 * - Interleaves 3-4 lesson grammar/phrase exercises from exercises.ts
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

  // 1. Pick up to 4 focus words from current lesson:
  //    Priority: short-term in-progress (lvl 1) -> brand new (lvl 0) -> medium-term (lvl 2-4) -> mastered refresh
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

  // 2. Pick up to 3 due SRS review words (prefer words from earlier lessons, then any due words)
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

  // 3. Pick 3-4 contextual exercises from the lesson (prefer uncompleted first)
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
  const targetExCount = focusWords.length === 0 ? Math.min(6, supportedExercises.length) : maxLessonExercises;
  const pickedExercises = [...uncompletedEx, ...completedEx].slice(0, targetExCount);

  // 4. Construct Wave 1 (introduction + review + first exercises) & Wave 2 (delayed active reinforcement)
  const wave1: FlowItem[] = [];
  const wave2: FlowItem[] = [];

  focusWords.forEach((word, idx) => {
    const lvl = getMemoryLevel(word.id);
    if (lvl === 0) {
      // Brand new word: gentle recognition first, then active recall/listen 4-5 steps later
      wave1.push(makeWordItem(word, "word_recognize", "new", allVocabulary, ++seq));
      const secondKind: Exclude<FlowItemKind, "lesson_exercise"> =
        idx % 2 === 0 ? "word_recall" : "word_listen";
      wave2.push(makeWordItem(word, secondKind, "reinforce", allVocabulary, ++seq));
    } else if (lvl === 1) {
      // Short-term: active recall first, then listening reinforcement
      wave1.push(makeWordItem(word, "word_recall", "reinforce", allVocabulary, ++seq));
      wave2.push(makeWordItem(word, "word_listen", "reinforce", allVocabulary, ++seq));
    } else if (lvl === 2) {
      wave1.push(
        makeWordItem(
          word,
          idx % 2 === 0 ? "word_listen" : "word_recall",
          "review",
          allVocabulary,
          ++seq,
        ),
      );
    } else {
      // Medium/long-term: productive recall (typing or listening)
      wave1.push(
        makeWordItem(
          word,
          idx % 2 === 0 ? "word_type" : "word_listen",
          "review",
          allVocabulary,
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
            ? "word_recall"
            : "word_listen"
          : idx % 2 === 0
            ? "word_type"
            : "word_listen";
    return makeWordItem(word, kind, "review", allVocabulary, ++seq);
  });

  const exerciseItems: FlowItem[] = pickedExercises.map((ex) => ({
    uid: `ex_${ex.id}_${++seq}`,
    kind: "lesson_exercise",
    source: "lesson_phrase",
    exercise: ex,
  }));

  // 5. Interleave wave1 + reviewItems + first half of exerciseItems, then wave2 + remaining exercises
  //    Ensures at least 3-4 intervening items between a new word's intro and reinforcement!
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
