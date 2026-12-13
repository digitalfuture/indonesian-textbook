import { defineStore } from "pinia";
import { ref, computed } from "vue";
import type { UserProgress } from "../utils/types";
import {
  saveProgress,
  getOrCreateProgress,
  updateStreak,
  updateStatistics,
  downloadProgressFile,
  importProgress,
  clearProgress,
  createDefaultProgress,
  exportProgress,
} from "../utils/storage";
import { lessons as lessonsId } from "../data/lessons";
import { lessonsRu } from "../data/lessonsRu";
import { exercises as exercisesId } from "../data/exercises";
import { exercisesRu } from "../data/exercisesRu";
import { vocabulary as vocabularyId } from "../data/vocabulary";
import { vocabularyRu } from "../data/vocabularyRu";
import { useLanguageStore } from "./language";

export const useProgressStore = defineStore("progress", () => {
  // Состояние
  const progress = ref<UserProgress>(createDefaultProgress());
  const isInitialized = ref(false);
  const lastLocalMutationAt = ref(0);

  function persist(syncCloud = true) {
    saveProgress(progress.value);
    if (syncCloud) {
      lastLocalMutationAt.value = Date.now();
    }
  }

  function replaceProgress(next: UserProgress) {
    progress.value = next;
    syncLearnedWordsFromLessons();
    reconcileLessonCompletions();
    checkAchievements();
    saveProgress(progress.value);
  }

  // Инициализация
  function init() {
    progress.value = getOrCreateProgress();
    syncLearnedWordsFromLessons();
    reconcileLessonCompletions();
    checkAchievements();
    isInitialized.value = true;
  }

  // Вычисляемые свойства
  const totalPoints = computed(() => progress.value.statistics.totalPoints);
  const exercisesCompleted = computed(
    () => progress.value.statistics.exercisesCompleted,
  );
  const wordsLearned = computed(() => progress.value.statistics.wordsLearned);
  const lessonsCompleted = computed(
    () => progress.value.statistics.lessonsCompleted,
  );
  const timeSpent = computed(() => progress.value.statistics.timeSpent);
  const streakDays = computed(() => progress.value.statistics.streakDays);
  const favoriteWords = computed(() => progress.value.favoriteWords);
  const achievements = computed(() => progress.value.achievements);
  const settings = computed(() => progress.value.settings);

  // Прогресс по урокам
  const lessonProgress = computed(() => {
    return (lessonId: number) => progress.value.lessons[lessonId];
  });

  const isLessonCompleted = computed(() => {
    return (lessonId: number) => {
      const lesson = progress.value.lessons[lessonId];
      return lesson?.isCompleted || false;
    };
  });

  // Прогресс по словам
  const wordProgress = computed(() => {
    return (wordId: number) => progress.value.vocabulary[wordId];
  });

  const isWordLearned = computed(() => {
    return (wordId: number) => {
      const word = progress.value.vocabulary[wordId];
      return word?.isLearned || false;
    };
  });

  // Вспомогательные функции для синхронизации слов из уроков
  function getLessonWords(lessonId: number): number[] {
    const langStore = useLanguageStore();
    const allLessons = langStore.targetLang === "id" ? lessonsId : lessonsRu;
    const lesson = allLessons.find((l) => l.id === lessonId);
    return lesson?.vocabulary || [];
  }

  function getLessonExercises(lessonId: number): number[] {
    const langStore = useLanguageStore();
    const allEx = langStore.targetLang === "id" ? exercisesId : exercisesRu;
    return allEx.filter((e) => e.lessonId === lessonId).map((e) => e.id);
  }

  /**
   * Returns true only when ALL vocabulary words of the lesson have been practiced
   * (memoryLevel >= 1) AND all lesson exercises are completed.
   * For Lesson 17 (AI chat with no static words/exercises), falls back to saved flag.
   */
  function isLessonRequirementsMet(lessonId: number): boolean {
    const wordIds = getLessonWords(lessonId);
    const exerciseIds = getLessonExercises(lessonId);
    if (wordIds.length === 0 && exerciseIds.length === 0) {
      return Boolean(progress.value.lessons[lessonId]?.isCompleted);
    }

    const wordsReady = wordIds.every((id) => getWordMemoryLevel(id) >= 1);
    if (!wordsReady) return false;

    const doneIds = progress.value.lessons[lessonId]?.completedExercises || [];
    return exerciseIds.every((id) => doneIds.includes(id));
  }

  /**
   * Reconciles stored lesson completion flags against real word & exercise progress
   * so partially finished lessons are never shown as "Completed".
   */
  function reconcileLessonCompletions() {
    const langStore = useLanguageStore();
    const allLessons = langStore.targetLang === "id" ? lessonsId : lessonsRu;
    let changed = false;

    for (const lesson of allLessons) {
      const wordIds = lesson.vocabulary || [];
      const exerciseIds = getLessonExercises(lesson.id);
      if (wordIds.length === 0 && exerciseIds.length === 0) continue;

      const met = isLessonRequirementsMet(lesson.id);
      const saved = progress.value.lessons[lesson.id];

      if (saved?.isCompleted && !met) {
        progress.value.lessons[lesson.id] = {
          ...saved,
          isCompleted: false,
          completedAt: undefined,
        };
        changed = true;
      } else if (!saved?.isCompleted && met) {
        progress.value.lessons[lesson.id] = {
          ...saved,
          completedExercises: saved?.completedExercises || [],
          score: saved?.score || 0,
          isCompleted: true,
          completedAt: saved?.completedAt || new Date().toISOString(),
        };
        changed = true;
      }
    }

    const actualCompletedCount = Object.values(progress.value.lessons).filter(
      (l) => l.isCompleted,
    ).length;

    if (progress.value.statistics.lessonsCompleted !== actualCompletedCount) {
      progress.value = updateStatistics(progress.value, {
        lessonsCompleted: actualCompletedCount,
      });
      changed = true;
    }

    // Keep "first_lesson" achievement consistent if no lessons are genuinely completed yet
    if (actualCompletedCount === 0) {
      const idx = progress.value.achievements.findIndex((a) => a.id === "first_lesson");
      if (idx >= 0) {
        progress.value.achievements.splice(idx, 1);
        changed = true;
      }
    }

    if (changed) {
      persist(false);
    }
  }

  function syncLearnedWordsFromLessons() {
    // Only reconcile statistics.wordsLearned from actual vocabulary mastery
    // (never auto-mark untested lesson words as learned).
    const currentLearnedCount = Object.values(progress.value.vocabulary).filter(
      (w) => w.isLearned,
    ).length;

    if (progress.value.statistics.wordsLearned !== currentLearnedCount) {
      progress.value = updateStatistics(progress.value, {
        wordsLearned: currentLearnedCount,
      });
      persist(false);
    }
  }

  // Методы для работы с уроками
  function completeLesson(lessonId: number, score: number = 0) {
    const lesson = progress.value.lessons[lessonId] || {
      isCompleted: false,
      completedExercises: [],
      score: 0,
    };

    progress.value.lessons[lessonId] = {
      ...lesson,
      isCompleted: true,
      completedAt: lesson.completedAt || new Date().toISOString(),
      score: Math.max(lesson.score, score),
    };

    const totalWordsLearned = Object.values(progress.value.vocabulary).filter(
      (w) => w.isLearned,
    ).length;

    // Обновляем статистику
    progress.value = updateStatistics(progress.value, {
      lessonsCompleted: Object.values(progress.value.lessons).filter(
        (l) => l.isCompleted,
      ).length,
      totalPoints: progress.value.statistics.totalPoints + score,
      wordsLearned: totalWordsLearned,
    });

    // Обновляем серию
    progress.value = updateStreak(progress.value);

    // Проверяем достижения
    checkAchievements();

    persist();
  }

  function uncompleteLesson(lessonId: number) {
    const lesson = progress.value.lessons[lessonId];
    if (!lesson) return;

    // Only mark as not completed while preserving completedExercises and score.
    // This allows retrying the lesson without losing progress counts.
    progress.value.lessons[lessonId] = {
      ...lesson,
      isCompleted: false,
      completedAt: undefined,
    };

    // Update only lessonsCompleted count; keep exercisesCompleted and totalPoints unchanged.
    progress.value = updateStatistics(progress.value, {
      lessonsCompleted: Object.values(progress.value.lessons).filter(
        (l) => l.isCompleted,
      ).length,
    });

    persist();
  }

  function resetLessonProgress(lessonId: number) {
    const lesson = progress.value.lessons[lessonId];
    if (!lesson) return;

    progress.value.lessons[lessonId] = {
      isCompleted: false,
      completedExercises: [],
      score: 0,
    };

    // Update lessonsCompleted count
    progress.value = updateStatistics(progress.value, {
      lessonsCompleted: Object.values(progress.value.lessons).filter(
        (l) => l.isCompleted,
      ).length,
    });

    persist();
  }

  function setLessonStep(
    lessonId: number,
    step: "theory" | "vocabulary" | "examples" | "exercises",
  ) {
    const lesson = progress.value.lessons[lessonId] || {
      isCompleted: false,
      completedExercises: [],
      score: 0,
    };

    progress.value.lessons[lessonId] = {
      ...lesson,
      currentStep: step,
    };

    persist();
  }

  function completeExercise(
    lessonId: number,
    exerciseId: number,
    score: number = 10,
  ) {
    const lesson = progress.value.lessons[lessonId] || {
      isCompleted: false,
      completedExercises: [],
      score: 0,
    };

    const isNewCompletion = !lesson.completedExercises.includes(exerciseId);
    if (isNewCompletion) {
      lesson.completedExercises.push(exerciseId);
    }

    progress.value.lessons[lessonId] = {
      ...lesson,
      score: isNewCompletion ? lesson.score + score : lesson.score,
    };

    // Обновляем статистику только для новых выполненных упражнений
    if (isNewCompletion) {
      progress.value = updateStatistics(progress.value, {
        exercisesCompleted: progress.value.statistics.exercisesCompleted + 1,
        totalPoints: progress.value.statistics.totalPoints + score,
      });
    }

    // Обновляем серию
    progress.value = updateStreak(progress.value);

    // Если все слова и все упражнения урока выполнены — автоматически завершаем урок
    if (!progress.value.lessons[lessonId]?.isCompleted && isLessonRequirementsMet(lessonId)) {
      completeLesson(lessonId, 0);
      return;
    }

    persist();
  }

  // Методы для работы со словами
  function markWordAsLearned(wordId: number) {
    const word = progress.value.vocabulary[wordId] || {
      isLearned: false,
      timesPracticed: 0,
    };

    if (!word.isLearned) {
      const nextReview = new Date();
      nextReview.setDate(nextReview.getDate() + 1);
      progress.value.vocabulary[wordId] = {
        ...word,
        isLearned: true,
        learnedAt: new Date().toISOString(),
        intervalDays: word.intervalDays || 1,
        ease: word.ease || 2.5,
        nextReviewAt: word.nextReviewAt || nextReview.toISOString(),
      };

      // Обновляем статистику
      progress.value = updateStatistics(progress.value, {
        wordsLearned: Object.values(progress.value.vocabulary).filter(
          (w) => w.isLearned,
        ).length,
      });

      checkAchievements();
      persist();
    }
  }

  function toggleWordLearned(wordId: number) {
    const word = progress.value.vocabulary[wordId] || {
      isLearned: false,
      timesPracticed: 0,
    };

    const nextLearned = !word.isLearned;
    const nextReview = new Date();
    nextReview.setDate(nextReview.getDate() + 1);
    progress.value.vocabulary[wordId] = {
      ...word,
      isLearned: nextLearned,
      learnedAt: nextLearned ? new Date().toISOString() : undefined,
      intervalDays: nextLearned ? word.intervalDays || 1 : undefined,
      nextReviewAt: nextLearned ? nextReview.toISOString() : undefined,
    };

    progress.value = updateStatistics(progress.value, {
      wordsLearned: Object.values(progress.value.vocabulary).filter(
        (w) => w.isLearned,
      ).length,
    });

    if (nextLearned) {
      checkAchievements();
    }
    persist();
  }

  // SRS: интервальное повторение слова (again / hard / good / easy)
  function reviewWordSRS(
    wordId: number,
    quality: "again" | "hard" | "good" | "easy",
  ): number {
    const prev = progress.value.vocabulary[wordId] || {
      isLearned: false,
      timesPracticed: 0,
    };

    const currentInterval = prev.intervalDays || 0;
    let ease = prev.ease || 2.5;
    let lapses = prev.lapses || 0;
    let nextInterval = 1;

    if (quality === "again") {
      nextInterval = 0;
      ease = Math.max(1.3, ease - 0.2);
      lapses += 1;
    } else if (quality === "hard") {
      nextInterval = currentInterval <= 1 ? 1 : Math.max(2, Math.round(currentInterval * 1.2));
      ease = Math.max(1.3, ease - 0.1);
    } else if (quality === "good") {
      if (currentInterval === 0) nextInterval = 1;
      else if (currentInterval === 1) nextInterval = 3;
      else if (currentInterval <= 3) nextInterval = 7;
      else nextInterval = Math.min(60, Math.round(currentInterval * ease));
    } else {
      // easy
      if (currentInterval === 0) nextInterval = 4;
      else if (currentInterval <= 3) nextInterval = 10;
      else nextInterval = Math.min(90, Math.round(currentInterval * ease * 1.3));
      ease = Math.min(3.0, ease + 0.15);
    }

    const nextDate = new Date();
    if (nextInterval > 0) {
      nextDate.setDate(nextDate.getDate() + nextInterval);
    }

    const nowLearned = quality !== "again" ? true : prev.isLearned;

    progress.value.vocabulary[wordId] = {
      ...prev,
      isLearned: nowLearned,
      learnedAt: prev.learnedAt || (nowLearned ? new Date().toISOString() : undefined),
      timesPracticed: (prev.timesPracticed || 0) + 1,
      lastPracticed: new Date().toISOString(),
      intervalDays: nextInterval,
      ease,
      lapses,
      nextReviewAt: nextDate.toISOString(),
    };

    progress.value = updateStatistics(progress.value, {
      wordsLearned: Object.values(progress.value.vocabulary).filter(
        (w) => w.isLearned,
      ).length,
    });
    progress.value = updateStreak(progress.value);
    checkAchievements();
    persist();

    return nextInterval;
  }

  function getNextReviewIntervalPreview(
    wordId: number,
    quality: "hard" | "good" | "easy",
  ): number {
    const prev = progress.value.vocabulary[wordId];
    const currentInterval = prev?.intervalDays || 0;
    const ease = prev?.ease || 2.5;
    if (quality === "hard") {
      return currentInterval <= 1 ? 1 : Math.max(2, Math.round(currentInterval * 1.2));
    }
    if (quality === "good") {
      if (currentInterval === 0) return 1;
      if (currentInterval === 1) return 3;
      if (currentInterval <= 3) return 7;
      return Math.min(60, Math.round(currentInterval * ease));
    }
    if (currentInterval === 0) return 4;
    if (currentInterval <= 3) return 10;
    return Math.min(90, Math.round(currentInterval * ease * 1.3));
  }

  const dueWordIds = computed<number[]>(() => {
    const now = Date.now();
    const oneDayMs = 24 * 60 * 60 * 1000;
    const ids: number[] = [];
    for (const [idStr, entry] of Object.entries(progress.value.vocabulary)) {
      if (!entry) continue;
      if (entry.nextReviewAt) {
        if (new Date(entry.nextReviewAt).getTime() <= now) {
          ids.push(Number(idStr));
        }
      } else if (entry.isLearned) {
        // Legacy learned words without nextReviewAt: due if learned > 1 day ago (or no date)
        const learnedTs = entry.learnedAt ? new Date(entry.learnedAt).getTime() : 0;
        if (!learnedTs || now - learnedTs >= oneDayMs) {
          ids.push(Number(idStr));
        }
      }
    }
    return ids;
  });

  // 3-фазная модель памяти для Единого Потока (Roediger & Karpicke / Nation / Expanding Retrieval)
  // Уровень 0 = новое
  // Уровень 1-2 = краткосрочная память (short): 10 мин -> 1 день
  // Уровень 3-4 = среднесрочная память (medium): 3 дня -> 7 дней
  // Уровень 5+  = долгосрочная память (long / усвоено): 14 -> 30 -> 60 дней
  function getWordMemoryLevel(wordId: number): number {
    const entry = progress.value.vocabulary[wordId];
    if (!entry) return 0;
    if (typeof entry.memoryLevel === "number") return entry.memoryLevel;
    // Обратная совместимость со старыми записями
    if (entry.isLearned) {
      if ((entry.intervalDays || 0) >= 7) return 5;
      if ((entry.intervalDays || 0) >= 3) return 4;
      if ((entry.timesPracticed || 0) >= 2) return 3;
      return 2;
    }
    return (entry.timesPracticed || 0) > 0 ? 1 : 0;
  }

  function getWordMemoryStage(wordId: number): "new" | "short" | "medium" | "long" {
    const lvl = getWordMemoryLevel(wordId);
    if (lvl <= 0) return "new";
    if (lvl <= 2) return "short";
    if (lvl <= 4) return "medium";
    return "long";
  }

  function recordFlowWordAnswer(wordId: number, correct: boolean) {
    const now = new Date();
    const nowIso = now.toISOString();
    const prev = progress.value.vocabulary[wordId] || {
      isLearned: false,
      timesPracticed: 0,
      intervalDays: 0,
      ease: 2.5,
      lapses: 0,
      memoryLevel: 0,
    };

    const prevLevel = getWordMemoryLevel(wordId);
    let nextLevel = prevLevel;
    let intervalDays = prev.intervalDays || 0;
    let ease = prev.ease || 2.5;
    let lapses = prev.lapses || 0;
    let lastIntervalBumpAt = prev.lastIntervalBumpAt;
    const nextDate = new Date(now.getTime());

    if (!correct) {
      lapses += 1;
      ease = Math.max(1.3, ease - 0.2);
      // Мягкий откат, чтобы слово сразу вернулось в закрепление
      nextLevel = prevLevel >= 4 ? 2 : Math.max(0, prevLevel - 1);
      intervalDays = 0;
      nextDate.setMinutes(nextDate.getMinutes() + 5);
    } else {
      const hoursSinceLastBump = lastIntervalBumpAt
        ? (now.getTime() - new Date(lastIntervalBumpAt).getTime()) / (1000 * 60 * 60)
        : 999;

      if (prevLevel < 2) {
        // Краткосрочная фаза: 0 -> 1 (10 мин), 1 -> 2 (1 день)
        nextLevel = prevLevel + 1;
        if (nextLevel === 1) {
          intervalDays = 0;
          nextDate.setMinutes(nextDate.getMinutes() + 10);
        } else {
          intervalDays = 1;
          nextDate.setDate(nextDate.getDate() + 1);
          lastIntervalBumpAt = nowIso;
        }
      } else if (hoursSinceLastBump >= 8 || !prev.nextReviewAt || new Date(prev.nextReviewAt).getTime() <= now.getTime()) {
        // Среднесрочная -> Долгосрочная: повышение уровня происходит через реальный интервал
        nextLevel = Math.min(7, prevLevel + 1);
        lastIntervalBumpAt = nowIso;
        if (nextLevel === 3) {
          intervalDays = 3;
        } else if (nextLevel === 4) {
          intervalDays = 7;
        } else if (nextLevel === 5) {
          intervalDays = 14;
        } else if (nextLevel === 6) {
          intervalDays = 30;
        } else {
          intervalDays = 60;
        }
        ease = Math.min(2.8, ease + 0.08);
        nextDate.setDate(nextDate.getDate() + intervalDays);
      } else {
        // Повторное верное извлечение в тот же день: укрепляем, но ждём паузы для следующего уровня
        nextLevel = prevLevel;
        if (!prev.nextReviewAt) {
          intervalDays = Math.max(1, intervalDays);
          nextDate.setDate(nextDate.getDate() + intervalDays);
        } else {
          nextDate.setTime(new Date(prev.nextReviewAt).getTime());
        }
      }
    }

    const nowMastered = nextLevel >= 5;
    const justMastered = nowMastered && prevLevel < 5;

    progress.value.vocabulary[wordId] = {
      ...prev,
      isLearned: nowMastered,
      learnedAt: nowMastered ? prev.learnedAt || nowIso : undefined,
      timesPracticed: (prev.timesPracticed || 0) + 1,
      lastPracticed: nowIso,
      intervalDays,
      nextReviewAt: nextDate.toISOString(),
      ease,
      lapses,
      memoryLevel: nextLevel,
      lastIntervalBumpAt,
    };

    progress.value = updateStatistics(progress.value, {
      wordsLearned: Object.values(progress.value.vocabulary).filter(
        (w) => w.isLearned,
      ).length,
      totalPoints: progress.value.statistics.totalPoints + (correct ? 5 : 0),
    });
    progress.value = updateStreak(progress.value);
    checkAchievements();
    persist();

    const stage: "new" | "short" | "medium" | "long" =
      nextLevel <= 0 ? "new" : nextLevel <= 2 ? "short" : nextLevel <= 4 ? "medium" : "long";

    return { prevLevel, nextLevel, stage, justMastered };
  }

  function getMemorySummary(wordIds?: number[]) {
    const langStore = useLanguageStore();
    const allIds =
      wordIds ??
      (langStore.targetLang === "id" ? vocabularyId : vocabularyRu).map((w) => w.id);
    const now = Date.now();
    let mastered = 0;
    let shortTerm = 0;
    let mediumTerm = 0;
    let unseen = 0;
    let dueCount = 0;

    for (const id of allIds) {
      const stage = getWordMemoryStage(id);
      if (stage === "long") mastered++;
      else if (stage === "medium") mediumTerm++;
      else if (stage === "short") shortTerm++;
      else unseen++;

      const entry = progress.value.vocabulary[id];
      if (entry?.nextReviewAt && new Date(entry.nextReviewAt).getTime() <= now) {
        dueCount++;
      }
    }

    return {
      total: allIds.length,
      mastered,
      inProgress: shortTerm + mediumTerm,
      shortTerm,
      mediumTerm,
      unseen,
      dueCount,
    };
  }

  // Журнал ошибок по упражнениям
  function recordExerciseMistake(exerciseId: number) {
    if (!progress.value.exerciseMistakes) {
      progress.value.exerciseMistakes = {};
    }
    const prev = progress.value.exerciseMistakes[exerciseId];
    progress.value.exerciseMistakes[exerciseId] = {
      count: (prev?.count || 0) + 1,
      lastMistakeAt: new Date().toISOString(),
    };
    persist();
  }

  function resolveExerciseMistake(exerciseId: number) {
    if (!progress.value.exerciseMistakes || !progress.value.exerciseMistakes[exerciseId]) {
      return;
    }
    const current = progress.value.exerciseMistakes[exerciseId];
    if (current.count <= 1) {
      delete progress.value.exerciseMistakes[exerciseId];
    } else {
      progress.value.exerciseMistakes[exerciseId] = {
        ...current,
        count: current.count - 1,
      };
    }
    persist();
  }

  const mistakeExerciseIds = computed<number[]>(() => {
    const map = progress.value.exerciseMistakes || {};
    return Object.entries(map)
      .filter(([, v]) => v && v.count > 0)
      .sort((a, b) => b[1].count - a[1].count)
      .map(([idStr]) => Number(idStr));
  });

  function practiceWord(wordId: number) {
    const word = progress.value.vocabulary[wordId] || {
      isLearned: false,
      timesPracticed: 0,
    };

    progress.value.vocabulary[wordId] = {
      ...word,
      timesPracticed: word.timesPracticed + 1,
      lastPracticed: new Date().toISOString(),
    };

    persist();
  }

  // Избранные слова
  function toggleFavoriteWord(wordId: number) {
    const index = progress.value.favoriteWords.indexOf(wordId);

    if (index === -1) {
      progress.value.favoriteWords.push(wordId);
    } else {
      progress.value.favoriteWords.splice(index, 1);
    }

    persist();
  }

  function isFavoriteWord(wordId: number): boolean {
    return progress.value.favoriteWords.includes(wordId);
  }

  // Освоение слов для ИИ-чата
  const wordMastery = computed(() => {
    return progress.value.wordMastery || {};
  });

  function getWordMastery(word: string): number {
    const key = word.toLowerCase().trim();
    return wordMastery.value[key] || 0;
  }

  function incrementWordMastery(word: string) {
    if (!progress.value.wordMastery) {
      progress.value.wordMastery = {};
    }
    const key = word.toLowerCase().trim();
    const current = progress.value.wordMastery[key] || 0;
    progress.value.wordMastery[key] = Math.min(5, current + 1);
    persist();
  }

  function resetWordMastery(word: string) {
    if (!progress.value.wordMastery) {
      progress.value.wordMastery = {};
    }
    const key = word.toLowerCase().trim();
    progress.value.wordMastery[key] = 0;
    persist();
  }

  // Настройки
  function updateSettings(newSettings: Partial<UserProgress["settings"]>) {
    progress.value.settings = {
      ...progress.value.settings,
      ...newSettings,
    };

    persist();
  }

  // Достижения
  function unlockAchievement(id: string, name: string, description: string) {
    const exists = progress.value.achievements.find((a) => a.id === id);

    if (!exists) {
      progress.value.achievements.push({
        id,
        name,
        description,
        unlockedAt: new Date().toISOString(),
      });

      persist();
    }
  }

  function hasAchievement(id: string): boolean {
    return progress.value.achievements.some((a) => a.id === id);
  }

  // Проверка достижений
  function checkAchievements() {
    // Пример достижений
    if (lessonsCompleted.value >= 1 && !hasAchievement("first_lesson")) {
      unlockAchievement("first_lesson", "Первый урок", "Завершите первый урок");
    }

    if (wordsLearned.value >= 50 && !hasAchievement("vocabulary_50")) {
      unlockAchievement("vocabulary_50", "Любитель слов", "Изучите 50 слов");
    }

    if (wordsLearned.value >= 100 && !hasAchievement("vocabulary_100")) {
      unlockAchievement(
        "vocabulary_100",
        "Словарный запас",
        "Изучите 100 слов",
      );
    }

    if (streakDays.value >= 7 && !hasAchievement("week_streak")) {
      unlockAchievement(
        "week_streak",
        "Недельная серия",
        "Занимайтесь 7 дней подряд",
      );
    }

    if (exercisesCompleted.value >= 50 && !hasAchievement("exercise_50")) {
      unlockAchievement("exercise_50", "Трудяга", "Выполните 50 упражнений");
    }
  }

  // Экспорт/Импорт
  function exportProgressDataInner(): string {
    return exportProgress(progress.value);
  }

  function downloadProgress() {
    downloadProgressFile(progress.value);
  }

  function importProgressData(jsonString: string): boolean {
    const imported = importProgress(jsonString);
    if (imported) {
      progress.value = imported;
      syncLearnedWordsFromLessons();
      reconcileLessonCompletions();
      checkAchievements();
      persist();
      return true;
    }
    return false;
  }

  function resetProgress() {
    clearProgress();
    progress.value = createDefaultProgress();
    persist(true);
  }

  // Обновление времени
  function addTimeSpent(minutes: number) {
    const prevBucket = Math.floor(progress.value.statistics.timeSpent / 5);
    const nextTime = progress.value.statistics.timeSpent + minutes;
    progress.value = updateStatistics(progress.value, {
      timeSpent: nextTime,
    });

    persist(Math.floor(nextTime / 5) !== prevBucket);
  }

  // Тематические словари (отдельный прогресс, не влияющий на 500 базовых слов)
  function isThematicWordLearned(key: string): boolean {
    return progress.value.thematicLearned?.includes(key) || false;
  }

  function toggleThematicWordLearned(key: string) {
    if (!progress.value.thematicLearned) {
      progress.value.thematicLearned = [];
    }
    const idx = progress.value.thematicLearned.indexOf(key);
    if (idx >= 0) {
      progress.value.thematicLearned.splice(idx, 1);
    } else {
      progress.value.thematicLearned.push(key);
      progress.value = updateStreak(progress.value);
    }
    persist();
  }

  function markThematicWordLearned(key: string) {
    if (!progress.value.thematicLearned) {
      progress.value.thematicLearned = [];
    }
    if (!progress.value.thematicLearned.includes(key)) {
      progress.value.thematicLearned.push(key);
      progress.value = updateStreak(progress.value);
      persist();
    }
  }

  // Массовые операции
  function markMultipleWordsAsLearned(wordIds: number[]) {
    wordIds.forEach((id) => markWordAsLearned(id));
  }

  function getLearningStats() {
    const langStore = useLanguageStore();
    const totalLessons = 16;
    const totalWords =
      langStore.targetLang === "id" ? vocabularyId.length : vocabularyRu.length;

    return {
      lessonProgress: Math.min(100, (lessonsCompleted.value / totalLessons) * 100),
      wordProgress: Math.min(100, (wordsLearned.value / totalWords) * 100),
      exerciseProgress: exercisesCompleted.value,
      totalPoints: totalPoints.value,
      streakDays: streakDays.value,
      timeSpent: timeSpent.value,
    };
  }

  return {
    // Состояние
    progress,
    isInitialized,
    lastLocalMutationAt,

    // Вычисляемые свойства
    totalPoints,
    exercisesCompleted,
    wordsLearned,
    lessonsCompleted,
    timeSpent,
    streakDays,
    favoriteWords,
    achievements,
    settings,
    lessonProgress,
    isLessonCompleted,
    wordProgress,
    isWordLearned,
    wordMastery,
    dueWordIds,
    mistakeExerciseIds,

    // Методы
    init,
    replaceProgress,
    getWordMastery,
    incrementWordMastery,
    resetWordMastery,
    completeLesson,
    uncompleteLesson,
    resetLessonProgress,
    isLessonRequirementsMet,
    setLessonStep,
    completeExercise,
    markWordAsLearned,
    toggleWordLearned,
    isThematicWordLearned,
    toggleThematicWordLearned,
    markThematicWordLearned,
    reviewWordSRS,
    getNextReviewIntervalPreview,
    getWordMemoryLevel,
    getWordMemoryStage,
    recordFlowWordAnswer,
    getMemorySummary,
    recordExerciseMistake,
    resolveExerciseMistake,
    practiceWord,
    toggleFavoriteWord,
    isFavoriteWord,
    updateSettings,
    unlockAchievement,
    hasAchievement,
    checkAchievements,
    exportProgressDataInner,
    downloadProgress,
    importProgressData,
    resetProgress,
    addTimeSpent,
    markMultipleWordsAsLearned,
    syncLearnedWordsFromLessons,
    getLearningStats,
  };
});
