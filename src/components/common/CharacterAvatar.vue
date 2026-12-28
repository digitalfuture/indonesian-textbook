<script setup lang="ts">
import { computed } from "vue";

export type CharacterId =
  | "ivan"
  | "anna"
  | "siti"
  | "putri"
  | "budi"
  | "ari"
  | "ratna"
  | "hendra"
  | "tokek"
  | "misha";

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

const ALLOWED_IDS: CharacterId[] = [
  "ivan",
  "anna",
  "siti",
  "putri",
  "budi",
  "ari",
  "ratna",
  "hendra",
  "tokek",
  "misha",
];

// Explicit varied pairings for each dialogue so the whole cast shines naturally
const DIALOGUE_CAST: Record<string, { A: CharacterId; B: CharacterId }> = {
  "d-greeting": { A: "ivan", B: "siti" },
  "d-cafe": { A: "anna", B: "ratna" },
  "d-market": { A: "anna", B: "ratna" },
  "d-direction": { A: "ivan", B: "budi" },
  "d-taxi": { A: "ivan", B: "ari" },
  "d-hotel": { A: "anna", B: "siti" },
  "d-doctor": { A: "ivan", B: "hendra" },
  "d-greeting-ru": { A: "budi", B: "anna" },
  "d-cafe-ru": { A: "budi", B: "ivan" },
  "d-direction-ru": { A: "siti", B: "ivan" },
};

function resolveCharacterId(
  char?: string,
  role?: string,
  dialogueId?: string,
  speaker?: string,
): CharacterId {
  const c = (char || "").toLowerCase();
  if (ALLOWED_IDS.includes(c as CharacterId)) return c as CharacterId;

  if (dialogueId && DIALOGUE_CAST[dialogueId]) {
    return speaker === "B" ? DIALOGUE_CAST[dialogueId].B : DIALOGUE_CAST[dialogueId].A;
  }

  const r = (role || "").toLowerCase();
  if (/иван|ivan|пассажир|penumpang|пациент|pasien/.test(r)) return "ivan";
  if (/анна|anna|покупател|pembeli|гость|pelanggan|tamu/.test(r)) return "anna";
  if (/сити|siti|администратор|resepsionis/.test(r)) return "siti";
  if (/путри|putri|школьн|учени|siswa|anak/.test(r)) return "putri";
  if (/буди|budi|прохож|warga/.test(r)) return "budi";
  if (/ари|ari|водител|supir|sopir/.test(r)) return "ari";
  if (/ратна|ratna|продавец|penjual|официант|pelayan|повар|koki|мама|ibu/.test(r)) return "ratna";
  if (/хендра|hendra|фармацевт|apoteker|врач|доктор|dokter|учитель|guru|pak\b|bapak/.test(r)) {
    return "hendra";
  }
  if (/токе|tokek|геккон/.test(r)) return "tokek";
  if (/миша|misha|медвед/.test(r)) return "misha";

  return speaker === "B" ? "siti" : "ivan";
}

const ACCENT_BG: Record<CharacterId, { bg: string; ring: string; headY: string }> = {
  ivan: { bg: "#DBEAFE", ring: "#3B82F6", headY: "10%" },
  anna: { bg: "#FFEDD5", ring: "#EA580C", headY: "10%" },
  siti: { bg: "#FEF3C7", ring: "#B45309", headY: "10%" },
  putri: { bg: "#CCFBF1", ring: "#0D9488", headY: "11%" },
  budi: { bg: "#D1FAE5", ring: "#059669", headY: "10%" },
  ari: { bg: "#E0E7FF", ring: "#6366F1", headY: "9%" },
  ratna: { bg: "#FCE7F3", ring: "#BE185D", headY: "10%" },
  hendra: { bg: "#FEF9C3", ring: "#CA8A04", headY: "10%" },
  tokek: { bg: "#E0F2FE", ring: "#0284C7", headY: "18%" },
  misha: { bg: "#DCFCE7", ring: "#15803D", headY: "14%" },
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

.char-sprite.variant-full.is-speaking .char-img {
  filter: drop-shadow(0 0 10px var(--char-ring, var(--primary)))
    drop-shadow(0 4px 10px rgba(0, 0, 0, 0.28));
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

@media (prefers-reduced-motion: reduce) {
  .char-sprite.variant-full.is-speaking {
    animation: none;
  }
}
</style>
