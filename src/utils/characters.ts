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
