<script lang="ts">
let avatarInstanceSeq = 0;
</script>

<script setup lang="ts">
import { computed } from "vue";

export type CharacterId =
  | "ivan"
  | "siti"
  | "budi"
  | "anna"
  | "chef"
  | "vendor"
  | "driver"
  | "receptionist"
  | "pharmacist"
  | "hendra";

export type CharacterMood = "neutral" | "happy" | "thinking";

const props = withDefaults(
  defineProps<{
    character?: CharacterId | string;
    role?: string;
    fallbackSpeaker?: string;
    mood?: CharacterMood;
    speaking?: boolean;
    size?: number;
    label?: string;
  }>(),
  {
    mood: "neutral",
    speaking: false,
    size: 42,
  },
);

function resolveCharacterId(char?: string, role?: string, speaker?: string): CharacterId {
  const c = (char || "").toLowerCase();
  const allowed: CharacterId[] = [
    "ivan",
    "siti",
    "budi",
    "anna",
    "chef",
    "vendor",
    "driver",
    "receptionist",
    "pharmacist",
    "hendra",
  ];
  if (allowed.includes(c as CharacterId)) return c as CharacterId;

  const r = (role || "").toLowerCase();
  if (/иван|ivan|турист|turis/.test(r)) return "ivan";
  if (/сити|siti/.test(r)) return "siti";
  if (/буди|budi|прохож|warga/.test(r)) return "budi";
  if (/анна|anna/.test(r)) return "anna";
  if (/официант|pelayan|повар|koki/.test(r)) return "chef";
  if (/продавец|penjual/.test(r)) return "vendor";
  if (/водител|supir|sopir/.test(r)) return "driver";
  if (/администратор|resepsionis/.test(r)) return "receptionist";
  if (/фармацевт|apoteker|врач|доктор|dokter/.test(r)) return "pharmacist";
  if (/хендра|hendra|пак\b|pak\b|господин|bapak/.test(r)) return "hendra";
  if (/гость|pelanggan|покупател|pembeli|пассажир|penumpang|tamu|пациент|pasien/.test(r)) {
    return "ivan";
  }

  return speaker === "B" ? "siti" : "ivan";
}

const id = computed<CharacterId>(() =>
  resolveCharacterId(props.character, props.role, props.fallbackSpeaker),
);

interface Palette {
  bg: string;
  ring: string;
  skin: string;
  skinShade: string;
  hair: string;
  outfit: string;
  accent: string;
}

const PALETTES: Record<CharacterId, Palette> = {
  ivan: {
    bg: "#DBEAFE",
    ring: "#3B82F6",
    skin: "#F8D2B8",
    skinShade: "#E7B494",
    hair: "#5C3D2E",
    outfit: "#2563EB",
    accent: "#60A5FA",
  },
  siti: {
    bg: "#FCE7F3",
    ring: "#EC4899",
    skin: "#D9A47D",
    skinShade: "#C18962",
    hair: "#E11D48", // hijab primary
    outfit: "#F472B6",
    accent: "#FBCFE8",
  },
  budi: {
    bg: "#DCFCE7",
    ring: "#16A34A",
    skin: "#C9926A",
    skinShade: "#AF7953",
    hair: "#1F2937",
    outfit: "#059669",
    accent: "#FDE68A",
  },
  anna: {
    bg: "#E0F2FE",
    ring: "#0284C7",
    skin: "#F9D6BF",
    skinShade: "#E8B79A",
    hair: "#D4A359",
    outfit: "#0EA5E9",
    accent: "#BAE6FD",
  },
  chef: {
    bg: "#FEF3C7",
    ring: "#D97706",
    skin: "#D49B72",
    skinShade: "#BC825A",
    hair: "#27272A",
    outfit: "#FFFFFF",
    accent: "#1F2937",
  },
  vendor: {
    bg: "#FFEDD5",
    ring: "#EA580C",
    skin: "#CD966E",
    skinShade: "#B37D56",
    hair: "#9A3412", // headscarf
    outfit: "#F59E0B",
    accent: "#FEF3C7",
  },
  driver: {
    bg: "#D1FAE5",
    ring: "#10B981",
    skin: "#C68E67",
    skinShade: "#AC7550",
    hair: "#18181B",
    outfit: "#10B981",
    accent: "#064E3B",
  },
  receptionist: {
    bg: "#EDE9FE",
    ring: "#7C3AED",
    skin: "#D9A47D",
    skinShade: "#BF8962",
    hair: "#1E1B4B",
    outfit: "#6D28D9",
    accent: "#F472B6",
  },
  pharmacist: {
    bg: "#CCFBF1",
    ring: "#0D9488",
    skin: "#DCAC88",
    skinShade: "#C4916E",
    hair: "#292524",
    outfit: "#F8FAFC",
    accent: "#0D9488",
  },
  hendra: {
    bg: "#FEF9C3",
    ring: "#CA8A04",
    skin: "#C68E67",
    skinShade: "#AB744F",
    hair: "#475569",
    outfit: "#92400E",
    accent: "#FCD34D",
  },
};

const p = computed(() => PALETTES[id.value]);
const isFemale = computed(
  () =>
    id.value === "siti" ||
    id.value === "anna" ||
    id.value === "vendor" ||
    id.value === "receptionist" ||
    id.value === "pharmacist",
);
const hasHijab = computed(() => id.value === "siti" || id.value === "vendor");
const hasGlasses = computed(() => id.value === "pharmacist" || id.value === "hendra");
const instanceId = ++avatarInstanceSeq;
const clipId = computed(() => `char-clip-${id.value}-${instanceId}`);
</script>

<template>
  <span
    class="char-avatar"
    :class="{ 'is-speaking': speaking, 'is-happy': mood === 'happy' }"
    :style="{
      width: `${size}px`,
      height: `${size}px`,
      '--char-ring': p.ring,
    }"
    :title="label || undefined"
    :aria-label="label || undefined"
    role="img"
  >
    <svg
      viewBox="0 0 64 64"
      :width="size"
      :height="size"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <clipPath :id="clipId">
          <circle cx="32" cy="32" r="30" />
        </clipPath>
      </defs>

      <!-- Soft pastel backdrop -->
      <circle cx="32" cy="32" r="30" :fill="p.bg" />

      <g :clip-path="`url(#${clipId})`">
        <!-- Back hair / hijab wrap -->
        <template v-if="hasHijab">
          <ellipse cx="32" cy="31" rx="18" ry="20" :fill="p.hair" />
          <path d="M14 38 C14 54 50 54 50 38 L54 64 L10 64 Z" :fill="p.hair" />
        </template>
        <template v-else-if="id === 'anna'">
          <path
            d="M14 30 C14 14 50 14 50 30 L51 46 C51 48 45 48 44 45 L44 36 L20 36 L20 45 C19 48 13 48 13 46 Z"
            :fill="p.hair"
          />
        </template>
        <template v-else-if="id === 'receptionist'">
          <circle cx="32" cy="12" r="6.5" :fill="p.hair" />
          <ellipse cx="32" cy="27" rx="15" ry="15" :fill="p.hair" />
        </template>
        <template v-else-if="id === 'pharmacist'">
          <path
            d="M15 29 C15 15 49 15 49 29 L49 44 C46 46 42 45 42 42 L22 42 C22 45 18 46 15 44 Z"
            :fill="p.hair"
          />
        </template>

        <!-- Shoulders & Outfit -->
        <path
          d="M10 64 C11 50 20 45 32 45 C44 45 53 50 54 64 Z"
          :fill="p.outfit"
        />

        <!-- Outfit Details per role -->
        <template v-if="id === 'ivan'">
          <!-- Backpack straps + collar -->
          <path d="M22 47 L20 64 M42 47 L44 64" stroke="#1E3A8A" stroke-width="3.2" stroke-linecap="round" />
          <path d="M25 46 Q32 52 39 46" :fill="p.accent" />
        </template>
        <template v-else-if="id === 'siti'">
          <path d="M18 49 Q32 56 46 49 L48 64 L16 64 Z" :fill="p.accent" opacity="0.55" />
          <path d="M22 45 Q32 51 42 45" :stroke="p.hair" stroke-width="2.5" stroke-linecap="round" fill="none" />
        </template>
        <template v-else-if="id === 'budi'">
          <!-- Subtle batik V-stripe -->
          <path d="M26 46 L32 54 L38 46" :stroke="p.accent" stroke-width="2.2" fill="none" stroke-linejoin="round" />
          <circle cx="32" cy="57" r="1.4" :fill="p.accent" />
          <circle cx="32" cy="61" r="1.4" :fill="p.accent" />
        </template>
        <template v-else-if="id === 'chef'">
          <!-- Dark apron & little bowtie -->
          <path d="M20 51 L44 51 L45 64 L19 64 Z" :fill="p.accent" />
          <path d="M26 48 L32 51 L26 53 Z M38 48 L32 51 L38 53 Z" fill="#DC2626" />
          <circle cx="32" cy="50.5" r="1.8" fill="#B91C1C" />
        </template>
        <template v-else-if="id === 'vendor'">
          <path d="M20 49 Q32 55 44 49" :stroke="p.accent" stroke-width="3" fill="none" />
          <path d="M18 55 L46 55" :stroke="p.accent" stroke-width="1.5" stroke-dasharray="3 3" />
        </template>
        <template v-else-if="id === 'driver'">
          <!-- Green polo jacket collar & stripe -->
          <path d="M25 46 L32 52 L39 46" :fill="p.accent" />
          <path d="M14 55 L24 55 M40 55 L50 55" :stroke="p.accent" stroke-width="2.5" stroke-linecap="round" />
        </template>
        <template v-else-if="id === 'receptionist'">
          <!-- Neat neck scarf -->
          <path d="M25 46 L32 53 L39 46" :fill="p.accent" />
          <path d="M32 52 L35 60 L29 60 Z" :fill="p.accent" />
        </template>
        <template v-else-if="id === 'pharmacist'">
          <!-- Lab coat lapels + teal cross badge -->
          <path d="M27 46 L32 58 L37 46" fill="#0F766E" opacity="0.25" />
          <path d="M26 46 L30 56 M38 46 L34 56" stroke="#CBD5E1" stroke-width="1.8" />
          <rect x="37" y="53" width="6.5" height="6.5" rx="1.5" fill="#0D9488" />
          <path d="M40.25 54.6 V57.9 M38.6 56.25 H41.9" stroke="#FFFFFF" stroke-width="1.4" stroke-linecap="round" />
        </template>
        <template v-else-if="id === 'hendra'">
          <path d="M26 46 L32 53 L38 46" :fill="p.accent" />
          <circle cx="24" cy="56" r="1.4" :fill="p.accent" opacity="0.65" />
          <circle cx="40" cy="56" r="1.4" :fill="p.accent" opacity="0.65" />
        </template>

        <!-- Neck -->
        <rect x="27" y="39" width="10" height="9" rx="4" :fill="p.skinShade" />

        <!-- Ears (when not covered by hijab) -->
        <template v-if="!hasHijab">
          <circle cx="19" cy="31" r="3.4" :fill="p.skin" />
          <circle cx="45" cy="31" r="3.4" :fill="p.skin" />
        </template>

        <!-- Face shape -->
        <ellipse cx="32" cy="29.5" rx="12.5" ry="13.5" :fill="p.skin" />

        <!-- Front Hair / Headgear -->
        <template v-if="id === 'ivan'">
          <path
            d="M19 27 C19 16 45 14 45 27 C43 21 38 19 33 21 C29 18 22 20 19 27 Z"
            :fill="p.hair"
          />
          <path d="M24 18 C27 14 35 13 40 17" stroke="#7A523E" stroke-width="2.2" stroke-linecap="round" opacity="0.65" />
        </template>
        <template v-else-if="id === 'budi'">
          <path
            d="M19 26 C18 14 46 14 45 26 C42 20 35 18 28 20 C24 21 21 23 19 26 Z"
            :fill="p.hair"
          />
        </template>
        <template v-else-if="id === 'anna'">
          <path
            d="M19 28 C19 16 45 16 45 28 C41 21 33 20 27 22 C23 23 21 25 19 28 Z"
            :fill="p.hair"
          />
        </template>
        <template v-else-if="id === 'chef'">
          <!-- Classic puffy chef/waiter cap -->
          <path d="M20 20 C17 12 27 10 32 13 C37 10 47 12 44 20 Z" fill="#FFFFFF" stroke="#E5E7EB" stroke-width="1" />
          <rect x="20.5" y="18" width="23" height="5" rx="2" fill="#F3F4F6" />
        </template>
        <template v-else-if="id === 'driver'">
          <!-- Friendly cap -->
          <path d="M19 23 C19 14 45 14 45 23 Z" :fill="p.accent" />
          <path d="M17 22.5 Q32 20 47 22.5 Q32 25.5 17 22.5 Z" fill="#047857" />
        </template>
        <template v-else-if="id === 'receptionist'">
          <path
            d="M19 27 C20 17 44 17 45 27 C39 21 28 21 19 27 Z"
            :fill="p.hair"
          />
        </template>
        <template v-else-if="id === 'pharmacist'">
          <path
            d="M19.5 27 C19.5 16.5 44.5 16.5 44.5 27 C39 20.5 27 21 19.5 27 Z"
            :fill="p.hair"
          />
        </template>
        <template v-else-if="id === 'hendra'">
          <!-- Traditional black peci / kopiah cap -->
          <path d="M19.5 21 L22 12.5 C27 11 37 11 42 12.5 L44.5 21 Z" fill="#1E293B" />
          <rect x="19.5" y="19.5" width="25" height="2.2" rx="1" fill="#FCD34D" opacity="0.65" />
        </template>

        <!-- Hijab inner frame highlight -->
        <template v-if="hasHijab">
          <path
            d="M19.5 28 C19.5 17.5 44.5 17.5 44.5 28"
            :stroke="p.accent"
            stroke-width="2"
            fill="none"
            opacity="0.7"
          />
        </template>

        <!-- Soft cheeks -->
        <circle cx="24" cy="33" r="2.6" fill="#F472B6" :opacity="mood === 'happy' ? 0.36 : 0.2" />
        <circle cx="40" cy="33" r="2.6" fill="#F472B6" :opacity="mood === 'happy' ? 0.36 : 0.2" />

        <!-- Eyebrows -->
        <template v-if="mood === 'thinking'">
          <path d="M24 25.5 Q27 24.5 29.5 25.5" stroke="#3F2E21" stroke-width="1.6" stroke-linecap="round" fill="none" />
          <path d="M34.5 24 Q37.5 23 40 24.5" stroke="#3F2E21" stroke-width="1.6" stroke-linecap="round" fill="none" />
        </template>
        <template v-else-if="isFemale">
          <path d="M24 25.2 Q26.8 23.8 29.4 25" stroke="#3F2E21" stroke-width="1.3" stroke-linecap="round" fill="none" />
          <path d="M34.6 25 Q37.2 23.8 40 25.2" stroke="#3F2E21" stroke-width="1.3" stroke-linecap="round" fill="none" />
        </template>

        <!-- Eyes -->
        <template v-if="mood === 'happy'">
          <path d="M24.2 29.5 Q27 26.8 29.8 29.5" stroke="#1F2937" stroke-width="2.1" stroke-linecap="round" fill="none" />
          <path d="M34.2 29.5 Q37 26.8 39.8 29.5" stroke="#1F2937" stroke-width="2.1" stroke-linecap="round" fill="none" />
        </template>
        <template v-else>
          <circle cx="27" cy="29" r="2.1" fill="#1F2937" />
          <circle cx="37" cy="29" r="2.1" fill="#1F2937" />
          <circle cx="27.7" cy="28.3" r="0.7" fill="#FFFFFF" />
          <circle cx="37.7" cy="28.3" r="0.7" fill="#FFFFFF" />
        </template>

        <!-- Glasses -->
        <template v-if="hasGlasses">
          <circle cx="27" cy="29" r="4.4" stroke="#334155" stroke-width="1.4" fill="none" />
          <circle cx="37" cy="29" r="4.4" stroke="#334155" stroke-width="1.4" fill="none" />
          <path d="M31.4 29 H32.6" stroke="#334155" stroke-width="1.4" />
        </template>

        <!-- Nose -->
        <path d="M32 30.8 Q33.2 32.5 31.6 33" stroke="#9A6B4C" stroke-width="1.2" stroke-linecap="round" fill="none" opacity="0.55" />

        <!-- Mouth -->
        <template v-if="mood === 'happy'">
          <path d="M27.5 35 Q32 40 36.5 35 Z" fill="#FFFFFF" stroke="#9F1239" stroke-width="1.1" stroke-linejoin="round" />
        </template>
        <template v-else-if="mood === 'thinking'">
          <path d="M29 36.2 Q32 35.4 35 36.4" stroke="#7C4D3A" stroke-width="1.7" stroke-linecap="round" fill="none" />
        </template>
        <template v-else>
          <path d="M28 35.2 Q32 38.4 36 35.2" stroke="#7C4D3A" stroke-width="1.8" stroke-linecap="round" fill="none" />
        </template>
      </g>

      <!-- Subtle border ring -->
      <circle cx="32" cy="32" r="30" :stroke="p.ring" stroke-width="1.6" stroke-opacity="0.38" />
    </svg>
  </span>
</template>

<style scoped>
.char-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  flex-shrink: 0;
  line-height: 0;
  transition: transform 0.22s ease, box-shadow 0.22s ease;
}

.char-avatar svg {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 50%;
}

.char-avatar.is-speaking {
  transform: scale(1.1);
  animation: charSpeakGlow 1.35s ease-in-out infinite;
}

@keyframes charSpeakGlow {
  0%,
  100% {
    box-shadow:
      0 0 0 2px var(--char-ring, var(--primary)),
      0 0 0 4px rgba(99, 102, 241, 0.2);
  }
  50% {
    box-shadow:
      0 0 0 2.5px var(--char-ring, var(--primary)),
      0 0 0 7px rgba(99, 102, 241, 0.14);
  }
}

@media (prefers-reduced-motion: reduce) {
  .char-avatar.is-speaking {
    animation: none;
    box-shadow: 0 0 0 2.5px var(--char-ring, var(--primary));
  }
}
</style>
