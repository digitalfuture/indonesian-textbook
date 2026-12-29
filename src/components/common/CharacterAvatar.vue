<script setup lang="ts">
import { computed } from "vue";
import { resolveCharacterId, type CharacterId } from "../../utils/characters";

export type { CharacterId };
export type CharacterMood = "neutral" | "happy" | "thinking";

const props = withDefaults(
  defineProps<{
    character?: CharacterId | string;
    role?: string;
    dialogueId?: string;
    fallbackSpeaker?: string;
    variant?: "full" | "portrait";
    mood?: CharacterMood;
    speaking?: boolean;
    flip?: boolean;
    size?: number;
    label?: string;
  }>(),
  {
    variant: "full",
    mood: "neutral",
    speaking: false,
    flip: false,
    size: 96,
  },
);

const ACCENT_BG: Record<CharacterId, { bg: string; ring: string; headY: string }> = {
  ivan: { bg: "#DBEAFE", ring: "#3B82F6", headY: "10%" },
  anna: { bg: "#FFEDD5", ring: "#EA580C", headY: "10%" },
  siti: { bg: "#FEF3C7", ring: "#B45309", headY: "10%" },
  putri: { bg: "#CCFBF1", ring: "#0D9488", headY: "11%" },
  budi: { bg: "#D1FAE5", ring: "#059669", headY: "10%" },
  ari: { bg: "#E0E7FF", ring: "#6366F1", headY: "9%" },
  ratna: { bg: "#FCE7F3", ring: "#BE185D", headY: "10%" },
  hendra: { bg: "#FEF9C3", ring: "#CA8A04", headY: "10%" },
  cendrawasih: { bg: "#FEF3C7", ring: "#059669", headY: "20%" },
  kanguru: { bg: "#FEF3C7", ring: "#D97706", headY: "16%" },
  udod: { bg: "#E0F2FE", ring: "#EA580C", headY: "28%" },
  burunduk: { bg: "#FEE2E2", ring: "#DC2626", headY: "18%" },
};

const id = computed<CharacterId>(() =>
  resolveCharacterId(props.character, props.role, props.dialogueId, props.fallbackSpeaker),
);

const meta = computed(() => ACCENT_BG[id.value]);

const imageSrc = computed(
  () => `${import.meta.env.BASE_URL}images/characters/${id.value}.webp`,
);
</script>

<template>
  <span
    class="char-sprite"
    :class="[
      `variant-${variant}`,
      {
        'is-speaking': speaking,
        'is-thinking': mood === 'thinking',
        'is-happy': mood === 'happy',
        'is-flipped': flip,
      },
    ]"
    :style="
      variant === 'portrait'
        ? {
            width: `${size}px`,
            height: `${size}px`,
            '--char-bg': meta.bg,
            '--char-ring': meta.ring,
            '--char-head-y': meta.headY,
          }
        : {
            height: `${size}px`,
            '--char-ring': meta.ring,
          }
    "
    :title="label || undefined"
    role="img"
    :aria-label="label || id"
  >
    <img
      :src="imageSrc"
      :alt="label || id"
      class="char-img"
      loading="lazy"
      decoding="async"
      draggable="false"
    />
  </span>
</template>

<style scoped>
.char-sprite {
  display: inline-flex;
  align-items: flex-end;
  justify-content: center;
  flex-shrink: 0;
  line-height: 0;
  user-select: none;
  transition: transform 0.24s ease, filter 0.24s ease;
}

.char-sprite.variant-full {
  width: auto;
}

.char-sprite.variant-full .char-img {
  height: 100%;
  width: auto;
  display: block;
  object-fit: contain;
  filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.22));
  transition: transform 0.24s ease, filter 0.24s ease;
}

.char-sprite.variant-full.is-flipped .char-img {
  transform: scaleX(-1);
}

.char-sprite.variant-full.is-speaking {
  animation: fullCharTalk 1.15s ease-in-out infinite;
}

.char-sprite.variant-full.is-happy:not(.is-speaking) {
  animation: fullCharHappy 0.55s cubic-bezier(0.22, 1, 0.36, 1) 1;
}

.char-sprite.variant-full.is-speaking .char-img {
  filter: drop-shadow(0 0 10px var(--char-ring, var(--primary)))
    drop-shadow(0 4px 10px rgba(0, 0, 0, 0.28));
}

.char-sprite.variant-full.is-happy .char-img {
  filter: drop-shadow(0 0 8px rgba(34, 197, 94, 0.45))
    drop-shadow(0 4px 8px rgba(0, 0, 0, 0.22));
}

.char-sprite.variant-full.is-thinking .char-img {
  opacity: 0.84;
}

.char-sprite.variant-portrait {
  border-radius: 50%;
  overflow: hidden;
  background: var(--char-bg, var(--bg-subtle));
  border: 1.5px solid var(--char-ring, var(--border));
  box-shadow: var(--shadow-xs);
}

.char-sprite.variant-portrait .char-img {
  width: 122%;
  height: 122%;
  object-fit: cover;
  object-position: 50% var(--char-head-y, 10%);
  transform: translateY(8%);
  display: block;
}

.char-sprite.variant-portrait.is-speaking {
  transform: scale(1.08);
  box-shadow: 0 0 0 3px var(--primary-soft-strong);
}

@keyframes fullCharTalk {
  0%,
  100% {
    transform: translateY(0) scale(1);
  }
  50% {
    transform: translateY(-4px) scale(1.04);
  }
}

@keyframes fullCharHappy {
  0% {
    transform: translateY(0) scale(1);
  }
  38% {
    transform: translateY(-8px) scale(1.06);
  }
  70% {
    transform: translateY(-2px) scale(1.02);
  }
  100% {
    transform: translateY(0) scale(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .char-sprite.variant-full.is-speaking,
  .char-sprite.variant-full.is-happy {
    animation: none;
  }
}
</style>
