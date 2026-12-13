<script setup lang="ts">
import type { PropType } from "vue";
import type { Lesson } from "../../utils/types";

export interface LessonMemoryInfo {
  mastered: number;
  inProgress: number;
  unseen: number;
  total: number;
}

defineProps({
  lesson: { type: Object as PropType<Lesson | null>, required: true },
  prevLesson: { type: Object as PropType<Lesson | null>, required: false },
  nextLesson: { type: Object as PropType<Lesson | null>, required: false },
  isCompleted: { type: Boolean, default: false },
  wordCount: { type: Number, default: 0 },
  exerciseCount: { type: Number, default: 0 },
  compact: { type: Boolean, default: false },
  currentStep: { type: String as PropType<"exercises" | "theory">, default: "exercises" },
  memorySummary: { type: Object as PropType<LessonMemoryInfo | null>, default: null },
});

const emit = defineEmits<{
  (e: "navigate", id: number): void;
  (e: "back-to-course"): void;
  (e: "toggle-step", step: "exercises" | "theory"): void;
}>();

function goToLesson(id?: number) {
  if (id) emit("navigate", id);
}
</script>

<template>
  <header class="lesson-header" :class="{ 'is-compact': compact }" v-if="lesson">
    <!-- Compact single-line bar on mobile/tablet; sticky sidebar card on desktop (>=1024px) -->
    <div v-if="compact" class="lesson-compact-bar">
      <div class="compact-left">
        <button
          class="back-link"
          :aria-label="$t('lesson.backToCourse')"
          @click="emit('back-to-course')"
          type="button"
        >
          <i class="pi pi-arrow-left"></i>
          <span class="back-link-text">{{ $t('lesson.backToCourse') }}</span>
        </button>

        <div class="compact-identity">
          <div class="compact-pill-row">
            <span class="lesson-pill">
              {{ $t('lesson.header.number', { id: lesson.id }) }}
            </span>
            <span v-if="isCompleted" class="completed-pill desktop-only-pill">
              <i class="pi pi-check-circle"></i>
            </span>
          </div>
          <span class="compact-title">{{ lesson.title }}</span>
          <p v-if="lesson.description" class="sidebar-desc">{{ lesson.description }}</p>
        </div>
      </div>

      <!-- Desktop sidebar lesson mastery progress -->
      <div
        v-if="memorySummary && memorySummary.total > 0"
        class="sidebar-memory-box"
      >
        <div class="sm-row">
          <span class="sm-label">{{ $t('flow.summary.mastered') }}</span>
          <strong class="sm-val">{{ memorySummary.mastered }} / {{ memorySummary.total }}</strong>
        </div>
        <div class="sm-track">
          <div
            class="sm-fill"
            :style="{
              width: Math.min(100, Math.round((memorySummary.mastered / memorySummary.total) * 100)) + '%',
            }"
          ></div>
        </div>
        <div class="sm-pills">
          <span class="sm-chip in-prog">{{ $t('flow.summary.inProgress') }}: {{ memorySummary.inProgress }}</span>
          <span class="sm-chip unseen">{{ $t('flow.summary.remaining') }}: {{ memorySummary.unseen }}</span>
        </div>
      </div>

      <div class="lesson-nav-arrows">
        <button
          class="btn btn-outline btn-sm step-switch-btn"
          @click="emit('toggle-step', currentStep === 'exercises' ? 'theory' : 'exercises')"
          type="button"
        >
          <i :class="currentStep === 'exercises' ? 'pi pi-book' : 'pi pi-bolt'"></i>
          <span>{{ $t(currentStep === 'exercises' ? 'flow.stepReviewTheory' : 'flow.stepPractice') }}</span>
        </button>
        <div class="lesson-prev-next">
          <button
            v-if="prevLesson"
            class="btn btn-outline btn-sm"
            @click="goToLesson(prevLesson.id)"
            type="button"
          >
            {{ $t('lesson.header.previous', { id: prevLesson.id }) }}
          </button>
          <button
            v-if="nextLesson"
            class="btn btn-outline btn-sm"
            @click="goToLesson(nextLesson.id)"
            type="button"
          >
            {{ $t('lesson.header.next', { id: nextLesson.id }) }}
          </button>
        </div>
      </div>
    </div>

    <template v-else>
      <div class="lesson-topbar">
        <button
          class="back-link"
          :aria-label="$t('lesson.backToCourse')"
          @click="emit('back-to-course')"
          type="button"
        >
          <i class="pi pi-arrow-left"></i>
          <span>{{ $t('lesson.backToCourse') }}</span>
        </button>

        <div class="lesson-nav-arrows">
          <button
            v-if="prevLesson"
            class="btn btn-outline btn-sm"
            @click="goToLesson(prevLesson.id)"
            type="button"
          >
            {{ $t('lesson.header.previous', { id: prevLesson.id }) }}
          </button>
          <button
            v-if="nextLesson"
            class="btn btn-outline btn-sm"
            @click="goToLesson(nextLesson.id)"
            type="button"
          >
            {{ $t('lesson.header.next', { id: nextLesson.id }) }}
          </button>
        </div>
      </div>

      <div class="lesson-hero-card">
        <div class="lesson-badges">
          <span class="lesson-pill">
            {{ $t('lesson.header.number', { id: lesson.id }) }}
          </span>
          <span v-if="isCompleted" class="completed-pill">
            <i class="pi pi-check-circle"></i>
            {{ $t('common.completed') }}
          </span>
        </div>

        <h1>{{ lesson.title }}</h1>
        <p class="lesson-description">{{ lesson.description }}</p>

        <div class="lesson-meta-row">
          <span class="meta-chip">
            <i class="pi pi-bolt"></i>
            {{ $t('flow.sessionDurationHint') }}
          </span>
        </div>

        <div v-if="lesson.objectives && lesson.objectives.length > 0" class="objectives-box">
          <span class="objectives-label">{{ $t('lesson.objectivesTitle') }}</span>
          <div class="objectives-list">
            <span v-for="(obj, i) in lesson.objectives" :key="i" class="objective-chip">
              <i class="pi pi-check"></i>
              {{ obj }}
            </span>
          </div>
        </div>
      </div>
    </template>
  </header>
</template>

<style scoped>
.lesson-header {
  margin-bottom: 1.5rem;
}

.lesson-header.is-compact {
  margin-bottom: 0.6rem;
}

.lesson-compact-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem;
  padding: 0.4rem 0.7rem;
  border-radius: var(--radius-md);
  background: var(--bg-card);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-xs);
}

.step-switch-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.compact-left {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
  flex: 1;
}

.compact-identity {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
  flex: 1;
}

.compact-pill-row {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  flex-shrink: 0;
}

.desktop-only-pill,
.sidebar-desc,
.sidebar-memory-box {
  display: none;
}

.lesson-prev-next {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.compact-title {
  font-size: 0.96rem;
  font-weight: 700;
  color: var(--text-h);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lesson-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-bottom: 1rem;
}

.back-link {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  background: none;
  border: none;
  color: var(--muted);
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
  padding: 0.35rem 0.5rem;
  border-radius: var(--radius-sm);
  transition: color 0.16s ease, background 0.16s ease;
}

.back-link:hover {
  color: var(--primary);
  background: var(--primary-soft);
}

.lesson-nav-arrows {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.lesson-hero-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  padding: 1.6rem 1.75rem;
  box-shadow: var(--shadow-sm);
}

.lesson-badges {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
  flex-wrap: wrap;
}

.lesson-pill {
  padding: 0.25rem 0.75rem;
  border-radius: 999px;
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 0.8rem;
  font-weight: 700;
}

.completed-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.25rem 0.75rem;
  border-radius: 999px;
  background: var(--success-soft);
  color: var(--success);
  font-size: 0.8rem;
  font-weight: 600;
}

.lesson-hero-card h1 {
  font-size: 1.85rem;
  margin-bottom: 0.45rem;
}

.lesson-description {
  font-size: 1rem;
  color: var(--text);
  margin-bottom: 1rem;
}

.lesson-meta-row {
  display: flex;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
}

.meta-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.38rem;
  font-size: 0.85rem;
  color: var(--muted);
  font-weight: 500;
}

.meta-chip i {
  font-size: 0.84rem;
  color: var(--primary);
}

.objectives-box {
  margin-top: 1.15rem;
  padding-top: 1rem;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.objectives-label {
  font-size: 0.78rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--muted);
}

.objectives-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.objective-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.28rem 0.7rem;
  border-radius: 999px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  font-size: 0.82rem;
  font-weight: 500;
  color: var(--text-h);
}

.objective-chip i {
  font-size: 0.72rem;
  color: var(--translation-color);
}

@media (min-width: 1024px) {
  .lesson-header.is-compact {
    margin-bottom: 0;
  }

  .lesson-compact-bar {
    flex-direction: column;
    align-items: stretch;
    gap: 0.95rem;
    padding: 1.15rem;
    border-radius: var(--radius-xl);
    box-shadow: var(--shadow-sm);
  }

  .compact-left {
    flex-direction: column;
    align-items: stretch;
    gap: 0.7rem;
  }

  .compact-left .back-link {
    align-self: flex-start;
    padding: 0.25rem 0.45rem;
    margin-left: -0.45rem;
    font-size: 0.85rem;
  }

  .compact-identity {
    flex-direction: column;
    align-items: flex-start;
    gap: 0.42rem;
  }

  .desktop-only-pill {
    display: inline-flex;
    padding: 0.22rem 0.45rem;
  }

  .compact-title {
    font-family: var(--font-display);
    font-size: 1.2rem;
    line-height: 1.28;
    white-space: normal;
    overflow: visible;
    text-overflow: initial;
  }

  .sidebar-desc {
    display: block;
    margin: 0;
    font-size: 0.84rem;
    line-height: 1.48;
    color: var(--muted);
  }

  .sidebar-memory-box {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    padding: 0.72rem 0.8rem;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .sm-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 0.8rem;
    color: var(--muted);
  }

  .sm-val {
    color: var(--text-h);
    font-weight: 700;
  }

  .sm-track {
    height: 6px;
    border-radius: 999px;
    background: var(--bg-card);
    border: 1px solid var(--border);
    overflow: hidden;
  }

  .sm-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--primary-gradient);
    transition: width 0.35s ease;
  }

  .sm-pills {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem;
    font-size: 0.74rem;
    color: var(--muted);
  }

  .sm-chip.in-prog {
    color: var(--primary);
    font-weight: 600;
  }

  .lesson-nav-arrows {
    flex-direction: column;
    align-items: stretch;
    gap: 0.55rem;
    padding-top: 0.75rem;
    border-top: 1px solid var(--border);
  }

  .step-switch-btn {
    width: 100%;
    justify-content: center;
  }

  .lesson-prev-next {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
    gap: 0.45rem;
  }

  .lesson-prev-next .btn {
    width: 100%;
    justify-content: center;
    padding-left: 0.55rem;
    padding-right: 0.55rem;
  }
}

@media (max-width: 768px) {
  .lesson-hero-card {
    padding: 1.25rem;
  }

  .lesson-hero-card h1 {
    font-size: 1.45rem;
  }

  .back-link-text {
    display: none;
  }

  .lesson-compact-bar {
    padding: 0.45rem 0.6rem;
  }

  .compact-title {
    font-size: 0.86rem;
  }
}
</style>
