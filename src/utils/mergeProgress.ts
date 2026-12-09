import type { UserProgress } from "./types";

function latestIso(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}

function earliestIso(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return new Date(a).getTime() <= new Date(b).getTime() ? a : b;
}

/**
 * Recursively strips `undefined` values so Cloud Firestore accepts the payload cleanly.
 */
export function sanitizeForFirestore<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => sanitizeForFirestore(item)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        clean[k] = sanitizeForFirestore(v);
      }
    }
    return clean as T;
  }
  return value;
}

/**
 * Non-destructively merges local and cloud UserProgress so signing in
 * preserves guest progress from both devices without losing lessons or words.
 */
export function mergeUserProgress(
  local: UserProgress,
  remote: UserProgress,
): UserProgress {
  // 1. Lessons
  const lessons: UserProgress["lessons"] = {};
  const lessonIds = new Set([
    ...Object.keys(local.lessons || {}),
    ...Object.keys(remote.lessons || {}),
  ]);
  for (const idStr of lessonIds) {
    const id = Number(idStr);
    const a = local.lessons?.[id];
    const b = remote.lessons?.[id];
    if (a && !b) {
      lessons[id] = { ...a, completedExercises: [...(a.completedExercises || [])] };
    } else if (!a && b) {
      lessons[id] = { ...b, completedExercises: [...(b.completedExercises || [])] };
    } else if (a && b) {
      const completedExercises = Array.from(
        new Set([...(a.completedExercises || []), ...(b.completedExercises || [])]),
      );
      lessons[id] = {
        isCompleted: Boolean(a.isCompleted || b.isCompleted),
        completedAt: earliestIso(a.completedAt, b.completedAt),
        completedExercises,
        score: Math.max(a.score || 0, b.score || 0),
        currentStep:
          (a.completedExercises?.length || 0) >= (b.completedExercises?.length || 0)
            ? a.currentStep || b.currentStep
            : b.currentStep || a.currentStep,
      };
    }
  }

  // 2. Core vocabulary + SRS metadata
  const vocabulary: UserProgress["vocabulary"] = {};
  const wordIds = new Set([
    ...Object.keys(local.vocabulary || {}),
    ...Object.keys(remote.vocabulary || {}),
  ]);
  for (const idStr of wordIds) {
    const id = Number(idStr);
    const a = local.vocabulary?.[id];
    const b = remote.vocabulary?.[id];
    if (a && !b) {
      vocabulary[id] = { ...a };
    } else if (!a && b) {
      vocabulary[id] = { ...b };
    } else if (a && b) {
      const aTime = a.lastPracticed ? new Date(a.lastPracticed).getTime() : 0;
      const bTime = b.lastPracticed ? new Date(b.lastPracticed).getTime() : 0;
      const newer = aTime >= bTime ? a : b;
      vocabulary[id] = {
        isLearned: Boolean(a.isLearned || b.isLearned),
        learnedAt: earliestIso(a.learnedAt, b.learnedAt),
        timesPracticed: Math.max(a.timesPracticed || 0, b.timesPracticed || 0),
        lastPracticed: latestIso(a.lastPracticed, b.lastPracticed),
        intervalDays: newer.intervalDays ?? a.intervalDays ?? b.intervalDays,
        nextReviewAt: newer.nextReviewAt ?? a.nextReviewAt ?? b.nextReviewAt,
        ease: newer.ease ?? a.ease ?? b.ease,
        lapses: Math.max(a.lapses || 0, b.lapses || 0),
        memoryLevel: Math.max(a.memoryLevel || 0, b.memoryLevel || 0),
        lastIntervalBumpAt: latestIso(a.lastIntervalBumpAt, b.lastIntervalBumpAt),
      };
    }
  }

  // 3. Exercise mistakes
  const exerciseMistakes: NonNullable<UserProgress["exerciseMistakes"]> = {};
  const mistakeIds = new Set([
    ...Object.keys(local.exerciseMistakes || {}),
    ...Object.keys(remote.exerciseMistakes || {}),
  ]);
  for (const idStr of mistakeIds) {
    const id = Number(idStr);
    const a = local.exerciseMistakes?.[id];
    const b = remote.exerciseMistakes?.[id];
    if (a && !b) exerciseMistakes[id] = { ...a };
    else if (!a && b) exerciseMistakes[id] = { ...b };
    else if (a && b) {
      const lastMistakeAt = latestIso(a.lastMistakeAt, b.lastMistakeAt) || a.lastMistakeAt;
      exerciseMistakes[id] = {
        count: Math.max(a.count || 0, b.count || 0),
        lastMistakeAt,
      };
    }
  }

  // 4. Favorites, thematic words, word mastery, achievements
  const favoriteWords = Array.from(
    new Set([...(local.favoriteWords || []), ...(remote.favoriteWords || [])]),
  );

  const thematicLearned = Array.from(
    new Set([...(local.thematicLearned || []), ...(remote.thematicLearned || [])]),
  );

  const wordMastery: Record<string, number> = { ...(remote.wordMastery || {}) };
  for (const [k, v] of Object.entries(local.wordMastery || {})) {
    wordMastery[k] = Math.max(wordMastery[k] || 0, v || 0);
  }

  const achMap = new Map<string, UserProgress["achievements"][number]>();
  for (const ach of [...(remote.achievements || []), ...(local.achievements || [])]) {
    if (!ach?.id) continue;
    const prev = achMap.get(ach.id);
    if (!prev) {
      achMap.set(ach.id, { ...ach });
    } else {
      achMap.set(ach.id, {
        ...prev,
        ...ach,
        unlockedAt: earliestIso(prev.unlockedAt, ach.unlockedAt),
      });
    }
  }

  // 5. Recomputed statistics
  const lessonsCompleted = Object.values(lessons).filter((l) => l.isCompleted).length;
  const wordsLearned = Object.values(vocabulary).filter((v) => v.isLearned).length;

  const statistics: UserProgress["statistics"] = {
    totalPoints: Math.max(
      local.statistics?.totalPoints || 0,
      remote.statistics?.totalPoints || 0,
    ),
    exercisesCompleted: Math.max(
      local.statistics?.exercisesCompleted || 0,
      remote.statistics?.exercisesCompleted || 0,
    ),
    wordsLearned,
    lessonsCompleted,
    timeSpent: Math.max(
      local.statistics?.timeSpent || 0,
      remote.statistics?.timeSpent || 0,
    ),
    streakDays: Math.max(
      local.statistics?.streakDays || 0,
      remote.statistics?.streakDays || 0,
    ),
    lastActivity: latestIso(
      local.statistics?.lastActivity,
      remote.statistics?.lastActivity,
    ),
  };

  // Prefer local device UI settings (darkMode/dailyGoal) if local already has activity
  const hasLocalActivity =
    Boolean(local.statistics?.lastActivity) ||
    Object.keys(local.lessons || {}).length > 0 ||
    Object.keys(local.vocabulary || {}).length > 0;

  return {
    lessons,
    vocabulary,
    exerciseMistakes,
    statistics,
    favoriteWords,
    settings: hasLocalActivity
      ? { ...remote.settings, ...local.settings }
      : { ...local.settings, ...remote.settings },
    achievements: Array.from(achMap.values()),
    wordMastery,
    thematicLearned,
  };
}
