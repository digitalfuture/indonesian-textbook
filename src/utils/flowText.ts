/**
 * Utilities for keeping the active learning flow clean, concise, and clutter-free:
 * - Strips literal etymologies ("(букв. '...')" / "(harfiah: ...)") from flow prompts,
 *   options, tooltips, and summaries (full literal info remains in the Dictionary).
 * - Matches concise lesson grammar rules (keyPoints) to the active word/phrase so
 *   theory surfaces organically right where it applies, 2-3 times without overload.
 */

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Removes literal translation annotations like `(букв. '...')`, `; букв. '...'`,
 * `(harfiah: ...)`, `(lit. ...)` for clean display inside learning flow UI.
 */
export function cleanFlowTranslation(raw: string): string {
  if (!raw) return "";
  return raw
    // 1. Standalone parenthetical literal note: "(букв. 'безопасный')", "(harfiah: ...)"
    .replace(
      /\s*\(\s*(?:букв\.?|досл\.?|harfiah:?|secara\s+harfiah:?|lit\.?)\s*[^)]*\)/gi,
      "",
    )
    // 2. Trailing literal clause inside parentheses: "(пожалуйста, не за что; букв. 'одинаково')"
    .replace(
      /\s*[;,]\s*(?:букв\.?|досл\.?|harfiah:?|secara\s+harfiah:?|lit\.?)\s*[^)]*(?=\))/gi,
      "",
    )
    // 3. Clean up any empty parens or awkward spacing
    .replace(/\s*\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;!?])/g, "$1")
    .trim();
}

export interface TranslationEmphasis {
  primary: string;
  secondary: string;
}

/**
 * Extracts a parenthetical register/context nuance from a cleaned word translation
 * (e.g. "я (неформально)" -> "неформально", "мы (включая собеседника)" -> "включая собеседника")
 * so cloze sentences unambiguously specify which register is expected.
 */
export function extractRegisterNote(rawTranslation: string): string | null {
  const clean = cleanFlowTranslation(rawTranslation);
  const m = clean.match(/\(([^()]{2,36})\)/);
  if (!m) return null;
  return m[1].trim();
}

const SYNONYM_GROUPS: string[][] = [
  // Indonesian register / synonym pairs
  ["saya", "aku"],
  ["kamu", "anda", "engkau"],
  ["dia", "beliau"],
  ["kita", "kami"],
  ["tidak", "tak"],
  ["mau", "ingin"],
  ["bisa", "dapat"],
  ["kenapa", "mengapa"],
  ["bagus", "baik"],
  ["senang", "gembira", "bahagia"],
  ["tolong", "silakan"],
  ["pria", "laki-laki"],
  ["wanita", "perempuan"],
  ["teman", "kawan", "sahabat"],
  ["rumah", "tempat tinggal"],
  ["melihat", "lihat", "menonton"],
  ["membaca", "baca"],
  ["menulis", "tulis"],
  ["membeli", "beli"],
  // Russian synonym / register pairs
  ["привет", "здравствуйте"],
  ["пока", "до свидания"],
  ["извините", "простите"],
  ["хорошо", "ладно"],
  ["ты", "вы"],
];

/**
 * Returns true when userInput is a valid synonym / alternative register
 * for the expected word (e.g. "saya" when practicing "aku").
 */
export function isKnownSynonym(userInput: string, expectedWords: string[]): boolean {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .trim();
  const u = norm(userInput);
  if (!u) return false;
  const expSet = new Set(expectedWords.map(norm).filter(Boolean));
  if (expSet.has(u)) return false;

  for (const group of SYNONYM_GROUPS) {
    if (group.includes(u) && group.some((g) => expSet.has(g))) {
      return true;
    }
  }
  return false;
}

/**
 * Splits a cleaned translation into the main core meaning (bold emphasis)
 * and secondary notes / extra synonyms (regular muted weight).
 * Examples:
 * - "что, вопросительная частица" -> { primary: "что", secondary: ", вопросительная частица" }
 * - "я (официально)" -> { primary: "я", secondary: " (официально)" }
 * - "пожалуйста (при просьбе), помогите" -> { primary: "пожалуйста", secondary: " (при просьбе), помогите" }
 */
export function splitTranslationEmphasis(raw: string): TranslationEmphasis {
  const clean = cleanFlowTranslation(raw);
  if (!clean) return { primary: "", secondary: "" };

  const match = clean.match(/[,;(]/);
  if (!match || typeof match.index !== "number" || match.index === 0) {
    return { primary: clean, secondary: "" };
  }

  const idx = match.index;
  const primary = clean.slice(0, idx).trim();
  const rest = clean.slice(idx).trim();
  if (!primary) return { primary: clean, secondary: "" };

  const secondary = rest.startsWith("(") ? ` ${rest}` : rest;
  return { primary, secondary };
}

export interface SentenceBoldPart {
  text: string;
  bold: boolean;
}

const RU_IRREGULAR_STEMS: Record<string, string[]> = {
  хотеть: ["хоч"],
  хотеться: ["хоч"],
  знать: ["зна"],
  писать: ["пиш"],
  мочь: ["мог", "мож"],
  бежать: ["бег", "беж"],
  ехать: ["ед"],
  поехать: ["поед"],
  жить: ["жив"],
  идти: ["ид", "шёл", "шел", "шла", "шли"],
  прийти: ["пришёл", "пришел", "пришла", "пришли", "прид", "прийд"],
  взять: ["возьм", "взя"],
  брать: ["бер", "брал"],
  быть: ["был", "буд"],
  дать: ["дай", "дам", "даш", "даст", "дал"],
  давать: ["да"],
  вставать: ["вста"],
  продавать: ["прода"],
  ложиться: ["лож"],
  класть: ["клад"],
  стать: ["стан", "стал"],
  любить: ["любл"],
  ждать: ["жд"],
  плыть: ["плыв"],
  деньги: ["денег", "деньг"],
};

const ID_VARIANT_ALIASES: Record<string, string[]> = {
  bapak: ["pak"],
  ibu: ["bu"],
  supir: ["sopir"],
  sopir: ["supir"],
};

const RU_VERB_ENDINGS =
  "(?:ю|у|и|ишь|ешь|ёшь|ит|ет|ёт|им|ем|ём|ите|ете|ёте|ят|ат|ут|ют|ил|ел|ал|ял|ла|ло|ли|й|йте|ь|ьте|ется|ётся|ится|аюсь|яюсь|уюсь|усь|юсь|иться|аться|еться|ся)?";

function runHighlightRegex(sentence: string, patterns: string[]): SentenceBoldPart[] {
  if (patterns.length === 0) return [];
  const re = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${patterns.join("|")})(?![\\p{L}\\p{N}])`,
    "giu",
  );

  const parts: SentenceBoldPart[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let matchedAny = false;
  while ((match = re.exec(sentence)) !== null) {
    matchedAny = true;
    if (match.index > lastIdx) {
      parts.push({ text: sentence.slice(lastIdx, match.index), bold: false });
    }
    parts.push({ text: match[0], bold: true });
    lastIdx = match.index + match[0].length;
    if (match[0].length === 0) break;
  }

  if (!matchedAny) return [];
  if (lastIdx < sentence.length) {
    parts.push({ text: sentence.slice(lastIdx), bold: false });
  }
  return parts;
}

/**
 * Splits an example sentence or tip into regular text and bold focus-word spans
 * so only the target word(s) of the current exercise stand out visually.
 */
export function highlightFocusWordsInSentence(
  sentence: string,
  focusWords: string[],
): SentenceBoldPart[] {
  if (!sentence) return [];
  const terms = Array.from(
    new Set(
      focusWords
        .flatMap((w) =>
          w
            .split(/[/,]/)
            .map((s) => s.replace(/\([^)]*\)/g, "").trim())
            .filter((s) => s.length >= 1),
        ),
    ),
  ).sort((a, b) => b.length - a.length);

  if (terms.length === 0) return [{ text: sentence, bold: false }];

  const patterns: string[] = [];
  for (const t of terms) {
    patterns.push(escapeRegExp(t));
    const lower = t.toLowerCase();

    // Known Indonesian spelling/vocative aliases (e.g. supir <-> sopir, bapak -> pak)
    const idAliases = ID_VARIANT_ALIASES[lower];
    if (idAliases) {
      for (const alias of idAliases) {
        patterns.push(escapeRegExp(alias));
      }
    }

    // Gentle Cyrillic inflection & verb conjugation stem support (e.g. "книга" -> "книгу", "говорить" -> "говорю")
    if (/[а-яё]/i.test(t) && !t.includes(" ") && t.length >= 4) {
      const stemLen = t.length >= 6 ? t.length - 2 : t.length - 1;
      patterns.push(`${escapeRegExp(t.slice(0, stemLen))}[\\p{L}]{0,4}`);

      const infMatch = lower.match(/^(.+?)(?:ться|овать|евать|ить|ать|еть|ять|уть|ыть|ти|чь)$/);
      if (infMatch && infMatch[1].length >= 3) {
        patterns.push(`${escapeRegExp(infMatch[1])}${RU_VERB_ENDINGS}`);
      }

      const irregulars = RU_IRREGULAR_STEMS[lower];
      if (irregulars) {
        for (const stem of irregulars) {
          patterns.push(`${escapeRegExp(stem)}${RU_VERB_ENDINGS}`);
        }
      }
    }
  }

  const primaryParts = runHighlightRegex(sentence, patterns);
  if (primaryParts.length > 0) return primaryParts;

  // Fallback for Indonesian affixed forms when exact root wasn't found (e.g. "nyanyi" -> "menyanyi", "ajar" -> "mengajar")
  const affixPatterns: string[] = [];
  for (const t of terms) {
    if (/^[a-z-]+$/i.test(t) && t.length >= 4) {
      const esc = escapeRegExp(t);
      affixPatterns.push(
        `(?:me|mem|men|meng|meny|ber|be|bel|ter|pe|pem|pen|peng|peny|per|ke|se|di)?${esc}(?:kan|an|i|nya|lah|kah)?`,
      );
      // Nasal consonant assimilation drop for k/p/t/s roots (e.g. tulis -> menulis, pakai -> memakai)
      if (/^[kpts]/i.test(t) && t.length >= 5) {
        affixPatterns.push(
          `(?:mem|men|meng|meny|pem|pen|peng|peny)${escapeRegExp(t.slice(1))}(?:kan|an|i|nya)?`,
        );
      }
    }
  }

  const fallbackParts = runHighlightRegex(sentence, affixPatterns);
  return fallbackParts.length > 0 ? fallbackParts : [{ text: sentence, bold: false }];
}

function matchesTargetLangScript(text: string, targetLang: string): boolean {
  if (targetLang === "ru") return /[а-яё]/i.test(text);
  return /[a-z]/i.test(text) && !/[а-яё]/i.test(text);
}

function addTargetPhraseTerms(out: Set<string>, phrase: string, targetLang: string) {
  const cleaned = phrase
    .replace(/^[.,!?;:«»"'()\s]+|[.,!?;:«»"'()\s]+$/g, "")
    .trim();
  if (!cleaned || !matchesTargetLangScript(cleaned, targetLang)) return;
  out.add(cleaned);

  const tokens = cleaned
    .split(/\s+/)
    .map((tok) => tok.replace(/^[.,!?;:«»"'()]+|[.,!?;:«»"'()]+$/g, ""))
    .filter(Boolean);
  if (tokens.length > 1) {
    for (const tok of tokens) {
      if (matchesTargetLangScript(tok, targetLang) && (tok.length >= 2 || targetLang === "ru")) {
        out.add(tok);
      }
    }
  }
}

/**
 * Extracts target-language focus words/phrases from a lesson exercise so
 * feedback tips consistently highlight the exercise's active word(s).
 */
export function extractExerciseFocusTerms(
  exercise: {
    question: string;
    correctAnswer: string | string[];
    stage2Answer?: string;
  },
  targetLang: string,
): string[] {
  const terms = new Set<string>();

  if (exercise.stage2Answer) {
    for (const variant of exercise.stage2Answer.split("|")) {
      addTargetPhraseTerms(terms, variant, targetLang);
    }
  }

  const answers = Array.isArray(exercise.correctAnswer)
    ? exercise.correctAnswer
    : [exercise.correctAnswer];
  for (const ans of answers) {
    if (ans) addTargetPhraseTerms(terms, ans, targetLang);
  }

  // For fill-in-the-blank prompts ("___"), highlight only the blank answer(s) above;
  // for translation/meaning prompts, also include quoted target-language phrases from the question.
  const isFillBlank = /_{2,}/.test(exercise.question);
  if (!isFillBlank || terms.size === 0) {
    const quotedRe = /["'«]([^"'»]+)["'»]/g;
    let m: RegExpExecArray | null;
    while ((m = quotedRe.exec(exercise.question)) !== null) {
      addTargetPhraseTerms(terms, m[1], targetLang);
    }
  }

  return Array.from(terms);
}

/**
 * Formats an exercise prompt so the question wrapper renders in regular weight
 * and the quoted target-language phrase (or quoted focus phrase when no target
 * phrase is present) renders in bold without quotation marks.
 */
export function formatExerciseQuestionParts(
  question: string,
  targetLang: string,
): SentenceBoldPart[] {
  if (!question) return [];

  interface QuotedSpan {
    start: number;
    end: number;
    inner: string;
    isTarget: boolean;
  }

  const quoteRe = /"([^"]+)"|'([^']+)'|«([^»]+)»/g;
  const spans: QuotedSpan[] = [];
  let m: RegExpExecArray | null;
  while ((m = quoteRe.exec(question)) !== null) {
    const inner = m[1] ?? m[2] ?? m[3] ?? "";
    if (!inner.trim()) continue;
    spans.push({
      start: m.index,
      end: m.index + m[0].length,
      inner,
      isTarget: matchesTargetLangScript(inner, targetLang),
    });
  }

  if (spans.length === 0) {
    return [{ text: question, bold: false }];
  }

  const hasTargetSpan = spans.some((s) => s.isTarget);
  const activeSpans = hasTargetSpan ? spans.filter((s) => s.isTarget) : spans;

  const parts: SentenceBoldPart[] = [];
  let cursor = 0;

  for (const span of activeSpans) {
    if (span.start > cursor) {
      parts.push({ text: question.slice(cursor, span.start), bold: false });
    }
    parts.push({ text: span.inner, bold: true });
    cursor = span.end;

    // Avoid awkward "??" or "!?" after stripping quotes around a phrase ending with ? or !
    if (/[?!]$/.test(span.inner) && question[cursor] === "?") {
      cursor += 1;
    }
  }

  if (cursor < question.length) {
    parts.push({ text: question.slice(cursor), bold: false });
  }

  return parts;
}

/**
 * Strips parenthetical examples `(...)` and trailing example clauses `: ...`
 * from a lesson keyPoint so incidental words inside illustrative examples
 * (e.g. "buku" inside "(Ini buku Ibu?)") never trigger an unrelated rule.
 */
function extractRuleSubjectText(kp: string): string {
  return kp
    .replace(/\([^)]*\)/g, " ")
    .replace(/:\s*[^—]+$/, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Finds the most relevant single grammar keyPoint for the given target word/phrase tokens.
 * Matches ONLY against the rule's own subject/definition (never against incidental words
 * inside parenthetical examples), prioritizing terms in the rule heading before "—".
 */
export function findMatchingGrammarRule(
  targetTerms: string[],
  keyPoints: string[],
): string | null {
  if (!keyPoints || keyPoints.length === 0 || targetTerms.length === 0) return null;

  const cleanTerms = Array.from(
    new Set(
      targetTerms
        .flatMap((t) =>
          t
            .split(/[/,\s]+/)
            .map((p) => p.replace(/^[.,!?;:«»"()']+|[.,!?;:«»"()']+$/g, "").trim())
            .filter((p) => p.length >= 2),
        ),
    ),
  );
  if (cleanTerms.length === 0) return null;

  let bestPoint: string | null = null;
  let bestScore = 0;

  for (const kp of keyPoints) {
    const subjectText = extractRuleSubjectText(kp);
    if (!subjectText) continue;

    const dashIdx = subjectText.indexOf("—");
    const head = dashIdx >= 0 ? subjectText.slice(0, dashIdx) : subjectText;
    const body = dashIdx >= 0 ? subjectText.slice(dashIdx + 1) : "";

    let score = 0;
    for (const term of cleanTerms) {
      const esc = escapeRegExp(term);
      const wordRe = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, "iu");
      const quotedRe = new RegExp(`['"«]${esc}['"»]`, "iu");

      if (wordRe.test(head)) {
        score += term.length >= 4 ? 10 : 8;
      } else if (quotedRe.test(body)) {
        score += term.length >= 4 ? 6 : 5;
      } else if (wordRe.test(body)) {
        score += term.length >= 4 ? 3 : 2;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestPoint = kp;
    }
  }

  return bestPoint ? cleanFlowTranslation(bestPoint) : null;
}

export interface MorphologyHint {
  ruleId: string;
  text: string;
}

const ID_BER_WORDS = new Set([
  "berkenalan",
  "bertemu",
  "berenang",
  "berdiri",
  "bersama",
  "belajar",
  "berangkat",
  "bekerja",
  "berbicara",
  "bermain",
  "berjalan",
  "bernama",
  "beristirahat",
  "berlibur",
  "berusaha",
  "berubah",
  "berhenti",
  "berhasil",
  "berpikir",
  "berbeda",
  "berasal",
]);

const ID_BER_FALSE = new Set([
  "beliau",
  "beri",
  "beli",
  "berapa",
  "belum",
  "belas",
  "berani",
  "berat",
  "bersih",
  "belakang",
  "beres",
  "belok",
  "beras",
  "beruang",
  "bersihkan",
]);

const ID_ME_VERBS = new Set([
  "membaca",
  "menulis",
  "mengerti",
  "merasa",
  "membeli",
  "memasak",
  "melihat",
  "menggunakan",
  "membuat",
  "mencari",
  "membantu",
  "mengambil",
  "membayar",
  "menunggu",
  "mendengar",
  "mengajar",
  "mengirim",
  "memakai",
  "membuka",
  "menutup",
  "menjawab",
  "mencoba",
  "memilih",
  "membawa",
]);

const ID_TER_WORDS = new Set([
  "terakhir",
  "terlambat",
  "terbaik",
  "terbesar",
  "terdekat",
  "terkenal",
  "terbuka",
  "tertutup",
  "tertidur",
  "terjadi",
  "tertarik",
  "termasuk",
  "termurah",
  "tertinggi",
]);

const ID_PE_AGENTS = new Set([
  "petani",
  "pedagang",
  "pengusaha",
  "perawat",
  "pembeli",
  "penulis",
  "pekerja",
  "pengajar",
  "pelajar",
  "penumpang",
  "pengunjung",
  "pelayan",
  "pemilik",
  "penerjemah",
]);

const ID_KE_AN_WORDS = new Set([
  "kecelakaan",
  "kesehatan",
  "keamanan",
  "kebaikan",
  "kehidupan",
  "kebiasaan",
  "keberangkatan",
  "kedatangan",
  "kebutuhan",
  "kesempatan",
  "kegiatan",
  "keadaan",
  "kecepatan",
  "kebersihan",
]);

const ID_PE_AN_WORDS = new Set([
  "perjalanan",
  "pelabuhan",
  "pekerjaan",
  "perkenalan",
  "pembayaran",
  "pelajaran",
  "pertanyaan",
  "pertemuan",
  "pengalaman",
  "perusahaan",
  "perpustakaan",
  "pendidikan",
]);

const ID_AN_NOUNS = new Set([
  "makanan",
  "minuman",
  "pakaian",
  "sarapan",
  "tulisan",
  "bacaan",
  "pilihan",
  "masakan",
  "jawaban",
  "catatan",
  "undangan",
  "bayaran",
  "aturan",
  "tujuan",
]);

const ID_KAN_VERBS = new Set([
  "bersihkan",
  "silakan",
  "maafkan",
  "berikan",
  "tunjukkan",
  "siapkan",
  "lakukan",
  "gunakan",
  "dengarkan",
  "jelaskan",
  "perhatikan",
  "lupakan",
  "letakkan",
  "kirimkan",
]);

const ID_NYA_WORDS = new Set([
  "biasanya",
  "artinya",
  "harganya",
  "rumahnya",
  "namanya",
  "sebaiknya",
  "akhirnya",
  "sebenarnya",
  "misalnya",
  "kelihatannya",
  "rasanya",
  "warnanya",
  "waktunya",
]);

/**
 * Detects stable, high-value morphological patterns (prefixes, suffixes, circumfixes,
 * reduplication) for the active word or phrase so the learner grasps word-building
 * organically inside the flow without memorizing grammar tables.
 */
export function findMorphologyHint(
  word: string,
  category: string | undefined,
  targetLang: string,
  vocabRootSet?: Set<string>,
): MorphologyHint | null {
  const clean = word.split(/[/,(]/)[0].trim().toLowerCase();
  if (!clean || clean.includes(" ")) return null;

  if (targetLang === "id") {
    // 0. Classifiers with se- ("один"): seorang (люди), sebuah (предметы), seekor (животные)
    if (clean === "seorang" || clean === "sebuah" || clean === "seekor") {
      return {
        ruleId: "id_se_classifier",
        text: "Приставка «se-» (один) + счётное слово: seorang — для людей (ставится перед профессией, как артикль), sebuah — для предметов, seekor — для животных.",
      };
    }

    // 1. Reduplication: sama-sama, jalan-jalan, siapa-siapa, laki-laki
    const redup = clean.match(/^([a-z]{2,})-\1$/);
    if (redup) {
      return {
        ruleId: "id_redup",
        text: `Удвоение через дефис («${clean}») передаёт множественность, неспешное действие (jalan-jalan) или устойчивую формулу (sama-sama).`,
      };
    }

    // 2. Prefix ber- / bel- / bekerja
    if (
      !ID_BER_FALSE.has(clean) &&
      (ID_BER_WORDS.has(clean) ||
        (category === "verb" &&
          /^ber[a-z]{3,}$/.test(clean) &&
          vocabRootSet?.has(clean.slice(3))))
    ) {
      const root =
        clean === "belajar"
          ? "ajar"
          : clean === "bekerja"
            ? "kerja"
            : clean.startsWith("ber")
              ? clean.slice(3)
              : "";
      const link = root && vocabRootSet?.has(root) ? ` (${root} → ${clean})` : "";
      return {
        ruleId: "id_ber",
        text: `Приставка «ber-» (и «bel-» в belajar) означает действие «для себя», состояние или взаимность — похоже на русское «-ся»${link}.`,
      };
    }

    // 3. Circumfix ke-...-an (abstract nouns / state)
    if (ID_KE_AN_WORDS.has(clean)) {
      return {
        ruleId: "id_ke_an",
        text: `Связка «ke-...-an» («${clean}») образует отвлечённое существительное или состояние (sehat → kesehatan, celaka → kecelakaan).`,
      };
    }

    // 4. Circumfix per-...-an / pe-...-an (process / place)
    if (ID_PE_AN_WORDS.has(clean)) {
      const link = clean === "perjalanan" ? " (jalan → perjalanan)" : "";
      return {
        ruleId: "id_pe_an",
        text: `Связка «per-...-an» / «pe-...-an» обозначает процесс действия или место${link}.`,
      };
    }

    // 5. Active verb prefix me-/mem-/men-/meng-/meny-
    if (ID_ME_VERBS.has(clean)) {
      const stemGuess = clean.replace(/^(mem|men|meng|meny|me)/, "");
      const link =
        stemGuess.length >= 3 && vocabRootSet?.has(stemGuess)
          ? ` (${stemGuess} → ${clean})`
          : "";
      return {
        ruleId: "id_me",
        text: `Приставка «me-/mem-/men-/meng-» образует активный глагол действия — буква меняется для плавного произношения${link}.`,
      };
    }

    // 6. Suffix -kan (causative / polite request)
    if (ID_KAN_VERBS.has(clean) && clean.endsWith("kan")) {
      const root = clean.slice(0, -3);
      const link = vocabRootSet?.has(root) ? ` (${root} → ${clean})` : "";
      return {
        ruleId: "id_kan",
        text: `Суффикс «-kan» придаёт значение «сделать каким-то / для кого-то» или вежливую просьбу${link}.`,
      };
    }

    // 7. Prefix ter- (superlative / accidental or completed state)
    if (ID_TER_WORDS.has(clean)) {
      return {
        ruleId: "id_ter",
        text: `Приставка «ter-» означает «самый…» (terbaik — лучший) или завершённое/невольное состояние (terakhir, terlambat).`,
      };
    }

    // 8. Prefix pe-/peng- (doer / profession)
    if (ID_PE_AGENTS.has(clean)) {
      return {
        ruleId: "id_pe_agent",
        text: `Приставка «pe-/peng-» обозначает деятеля или профессию: petani (фермер), pedagang (торговец), perawat (медсестра).`,
      };
    }

    // 9. Suffix -an (noun result / object from verb)
    if (
      ID_AN_NOUNS.has(clean) ||
      (category === "noun" &&
        clean.endsWith("an") &&
        clean.length >= 6 &&
        vocabRootSet?.has(clean.slice(0, -2)))
    ) {
      const root = clean.slice(0, -2);
      const link = vocabRootSet?.has(root) ? ` (${root} → ${clean})` : "";
      return {
        ruleId: "id_an",
        text: `Суффикс «-an» превращает глагол в предмет или результат действия${link}.`,
      };
    }

    // 10. Suffix -nya (definite / "its, his, her")
    if (ID_NYA_WORDS.has(clean)) {
      return {
        ruleId: "id_nya",
        text: `Суффикс «-nya» в конце слова означает «его / её / этот» (как артикль «the»): harga → harganya.`,
      };
    }

    return null;
  }

  // Russian course morphology hints (in Indonesian for Indonesian learners)
  if (targetLang === "ru") {
    // 1. Reflexive verbs -ся / -сь (analogous to Indonesian ber-)
    if (category === "verb" && /(ся|сь)$/.test(clean) && clean.length >= 5) {
      return {
        ruleId: "ru_sya",
        text: `Akhiran «-ся / -сь» pada kata kerja («${clean}») mirip awalan «ber-» dalam bahasa Indonesia (tindakan refleksif/saling).`,
      };
    }

    // 2. Verb infinitive -ть / -ти / -чь
    if (category === "verb" && /(ть|ти|чь)$/.test(clean) && clean.length >= 4) {
      return {
        ruleId: "ru_inf",
        text: `Bentuk dasar kata kerja bahasa Rusia hampir selalu berakhiran «-ть» (contoh: работать, читать, жить).`,
      };
    }

    // 3. Adverbs ending in -о
    if (category === "adverb" && /о$/.test(clean) && clean.length >= 4) {
      return {
        ruleId: "ru_adv_o",
        text: `Banyak kata keterangan (adverbia) bahasa Rusia berakhiran «-о» (хорошо, быстро, далеко, дорого).`,
      };
    }

    // 4. Noun grammatical gender hints by ending
    if (category === "noun" && clean.length >= 3) {
      if (/[ая]$/.test(clean)) {
        return {
          ruleId: "ru_gender_f",
          text: `Kata benda berakhiran «-а / -я» («${clean}») umumnya bergender feminin (женский род) dalam bahasa Rusia.`,
        };
      }
      if (/[ое]$/.test(clean)) {
        return {
          ruleId: "ru_gender_n",
          text: `Kata benda berakhiran «-о / -е» («${clean}») umumnya bergender netral (средний род) dalam bahasa Rusia.`,
        };
      }
    }
  }

  return null;
}
