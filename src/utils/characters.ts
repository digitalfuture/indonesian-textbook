export type CharacterId =
  | "ivan"
  | "anna"
  | "siti"
  | "putri"
  | "budi"
  | "ari"
  | "ratna"
  | "hendra"
  | "cendrawasih"
  | "kanguru"
  | "udod"
  | "burunduk";

export type CharacterGender = "male" | "female";

export const ALLOWED_CHARACTER_IDS: CharacterId[] = [
  "ivan",
  "anna",
  "siti",
  "putri",
  "budi",
  "ari",
  "ratna",
  "hendra",
  "cendrawasih",
  "kanguru",
  "udod",
  "burunduk",
];

export const CHARACTER_GENDER: Record<CharacterId, CharacterGender> = {
  ivan: "male",
  anna: "female",
  siti: "female",
  putri: "female",
  budi: "male",
  ari: "male",
  ratna: "female",
  hendra: "male",
  cendrawasih: "female",
  kanguru: "male",
  udod: "male",
  burunduk: "male",
};

export const CHARACTER_VOICE: Record<CharacterId, string> = {
  siti: "Sulafat",
  anna: "Kore",
  ratna: "Vindemiatrix",
  putri: "Aoede",
  budi: "Puck",
  ivan: "Achird",
  hendra: "Charon",
  ari: "Fenrir",
  cendrawasih: "Aoede",
  kanguru: "Puck",
  udod: "Achird",
  burunduk: "Puck",
};

export function getCharacterVoice(id: CharacterId): string {
  return CHARACTER_VOICE[id] || "Sulafat";
}

/**
 * Verified dialogue pairings aligned with:
 * - explicit names and titles in dialogue text (Ivan Smirnov, Siti, Budi, Anna, Mas, Bu, Pak)
 * - alternating male/female speakers so TTS voices are clearly distinguishable
 */
export const DIALOGUE_CAST: Record<string, { A: CharacterId; B: CharacterId }> = {
  "d-greeting": { A: "ivan", B: "siti" }, // Ivan + Siti
  "d-cafe": { A: "anna", B: "budi" }, // Guest (F) + Waiter "Mas" (M)
  "d-market": { A: "ivan", B: "ratna" }, // Buyer "Mas" (M) + Seller "Bu" (F)
  "d-direction": { A: "anna", B: "hendra" }, // Tourist (F) + Local "Pak" (M)
  "d-taxi": { A: "anna", B: "budi" }, // Passenger (F) + Driver "Pak" (M)
  "d-hotel": { A: "ivan", B: "siti" }, // Guest "Ivan Smirnov" (M) + Receptionist (F)
  "d-doctor": { A: "anna", B: "hendra" }, // Patient (F) + Pharmacist (M)
  "d-greeting-ru": { A: "budi", B: "anna" }, // Budi (M) + Anna (F)
  "d-cafe-ru": { A: "siti", B: "ivan" }, // Guest (F) + Waiter (M)
  "d-direction-ru": { A: "budi", B: "anna" }, // Tourist (M) + Local (F)
};

export function resolveCharacterId(
  char?: string,
  role?: string,
  dialogueId?: string,
  speaker?: string,
): CharacterId {
  const c = (char || "").toLowerCase();
  if (ALLOWED_CHARACTER_IDS.includes(c as CharacterId)) return c as CharacterId;

  if (dialogueId && DIALOGUE_CAST[dialogueId]) {
    return speaker === "B" ? DIALOGUE_CAST[dialogueId].B : DIALOGUE_CAST[dialogueId].A;
  }

  const r = (role || "").toLowerCase();
  if (/иван|ivan|пассажир|penumpang|пациент|pasien/.test(r)) return "ivan";
  if (/анна|anna|покупател|pembeli|гость|pelanggan|tamu/.test(r)) return "anna";
  if (/сити|siti|администратор|resepsionis/.test(r)) return "siti";
  if (/путри|putri|школьн|учени|siswa|anak/.test(r)) return "putri";
  if (/буди|budi|прохож|warga|водител|supir|sopir|официант|pelayan/.test(r)) return "budi";
  if (/ари|ari/.test(r)) return "ari";
  if (/ратна|ratna|продавец|penjual|повар|koki|мама|ibu/.test(r)) return "ratna";
  if (/хендра|hendra|фармацевт|apoteker|врач|доктор|dokter|учитель|guru|pak\b|bapak/.test(r)) {
    return "hendra";
  }
  if (/райск|чендравасих|cendrawasih/.test(r)) return "cendrawasih";
  if (/кенгуру|kanguru/.test(r)) return "kanguru";
  if (/удод|udod|hoopoe/.test(r)) return "udod";
  if (/бурундук|burunduk/.test(r)) return "burunduk";

  return speaker === "B" ? "siti" : "ivan";
}

export function getCharacterGender(id: CharacterId): CharacterGender {
  return CHARACTER_GENDER[id] || "male";
}

const CHARACTER_LABELS: Record<CharacterId, { ru: string; id: string }> = {
  ivan: { ru: "Иван", id: "Ivan" },
  anna: { ru: "Анна", id: "Anna" },
  siti: { ru: "Сити", id: "Siti" },
  putri: { ru: "Путри", id: "Putri" },
  budi: { ru: "Буди", id: "Budi" },
  ari: { ru: "Ари", id: "Ari" },
  ratna: { ru: "Бу Ратна", id: "Bu Ratna" },
  hendra: { ru: "Пак Хендра", id: "Pak Hendra" },
  cendrawasih: { ru: "Чендравасих", id: "Cendrawasih" },
  kanguru: { ru: "Кенгуру", id: "Kanguru Pohon" },
  udod: { ru: "Удод", id: "Burung Hudhud" },
  burunduk: { ru: "Бурундук", id: "Tupai Tanah" },
};

export function getCharacterName(id: CharacterId, interfaceLang = "ru"): string {
  const entry = CHARACTER_LABELS[id];
  if (!entry) return id;
  return interfaceLang === "id" ? entry.id : entry.ru;
}

function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const ID_FLOW_POOL: CharacterId[] = [
  "siti",
  "budi",
  "putri",
  "ari",
  "ratna",
  "hendra",
  "ivan",
  "anna",
  "cendrawasih",
  "kanguru",
];

const RU_FLOW_POOL: CharacterId[] = [
  "anna",
  "ivan",
  "budi",
  "siti",
  "udod",
  "burunduk",
];

/**
 * Picks a context-appropriate, deterministic full-body character for a flow exercise step
 * so characters match the sentence situation (school -> Putri, market/food -> Bu Ratna,
 * formal/doctor/Pak -> Pak Hendra, travel -> Ivan/Anna, animals/nature -> mascots).
 */
export function pickExerciseCharacter(
  contextText: string,
  seedKey: string,
  targetLang: string,
): CharacterId {
  const txt = (contextText || "").toLowerCase();
  const h = stableHash(seedKey || txt);

  if (targetLang === "id") {
    if (/\b(pak|bapak|beliau|dokter|apotek|obat|sakit|perawat|врач|доктор|лекарств|уважаем)\b/i.test(txt)) {
      return "hendra";
    }
    if (/\b(ibu|bu\b|makan|nasi|minum|kopi|teh|pasar|beli|harga|murah|mahal|buah|masak|koki|еда|рис|рынок|готов|повар|мама)\b/i.test(txt)) {
      return "ratna";
    }
    if (/\b(sekolah|siswa|belajar|anak|kecil|bermain|satu|dua|tiga|школ|ученик|ребёнок|числ)\b/i.test(txt)) {
      return "putri";
    }
    if (/\b(rusia|hotel|bandara|kamar|paspor|ivan|иван|росси|отел|аэропорт)\b/i.test(txt)) {
      return h % 2 === 0 ? "ivan" : "anna";
    }
    if (/\b(musik|hp|telepon|jalan-jalan|kamu|aku|teman|неформальн|друг)\b/i.test(txt)) {
      return h % 2 === 0 ? "ari" : "budi";
    }
    if (/\b(kucing|anjing|burung|ikan|hutan|pohon|bunga|кошк|собак|птиц|лес|животн)\b/i.test(txt)) {
      return h % 2 === 0 ? "cendrawasih" : "kanguru";
    }
    return ID_FLOW_POOL[h % ID_FLOW_POOL.length];
  }

  // Russian-learning mode (ID -> RU)
  if (/\b(птиц|лес|животн|собак|кошк|медведь|burung|hutan|hewan)\b/i.test(txt)) {
    return h % 2 === 0 ? "udod" : "burunduk";
  }
  return RU_FLOW_POOL[h % RU_FLOW_POOL.length];
}

export function pickSummaryMascot(targetLang: string, accuracyPct: number): CharacterId {
  if (targetLang === "ru") {
    return accuracyPct >= 85 ? "udod" : "burunduk";
  }
  return accuracyPct >= 85 ? "cendrawasih" : "kanguru";
}
