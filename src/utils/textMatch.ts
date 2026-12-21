// Shared answer normalization and soft typo checking (Levenshtein distance)

export function normalizeAnswer(s: string): string {
  if (!s) return "";
  const v = s.normalize ? s.normalize("NFKC") : s;
  try {
    return v
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^\p{L}\p{N}\s]/gu, "")
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    return v
      .toLowerCase()
      .replace(/[^\w\s]|_/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
}

/**
 * Lenient normalization for typed answers: hyphens/dashes are treated as spaces so
 * "sama-sama", "sama sama" and "Sama – sama" are all equivalent (and so are
 * "kupu-kupu" / "kupu kupu"). Not used for word-bank tokens (they stay atomic).
 */
export function normalizeLoose(s: string): string {
  return normalizeAnswer((s || "").replace(/[-\u2010-\u2015]/g, " "));
}

/** True when strings differ only by spaces/hyphens, e.g. "samasama" vs "sama-sama". */
function equalIgnoringSeparators(userInput: string, expected: string): boolean {
  if (!/[-\u2010-\u2015\s]/.test(expected)) return false;
  const strip = (s: string) => normalizeLoose(s).replace(/\s+/g, "");
  const u = strip(userInput);
  return u.length > 0 && u === strip(expected);
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }

  return prev[b.length];
}

export interface AnswerCheckResult {
  isCorrect: boolean;
  isTypoAccepted: boolean;
  matchedExpected: string;
}

export function evaluateTextAnswer(
  userInput: string,
  expectedRaw: string,
): AnswerCheckResult {
  const userNorm = normalizeLoose(userInput);
  const candidates = expectedRaw
    .split(/[|/;]/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (!userNorm || candidates.length === 0) {
    return { isCorrect: false, isTypoAccepted: false, matchedExpected: candidates[0] || expectedRaw };
  }

  // 1. Exact normalized match (hyphen == space)
  for (const cand of candidates) {
    if (normalizeLoose(cand) === userNorm || equalIgnoringSeparators(userInput, cand)) {
      return { isCorrect: true, isTypoAccepted: false, matchedExpected: cand };
    }
  }

  // 2. Soft typo tolerance (1 edit for >= 5 chars, 2 edits for >= 14 chars)
  for (const cand of candidates) {
    const candNorm = normalizeLoose(cand);
    const maxDist = candNorm.length >= 14 ? 2 : candNorm.length >= 5 ? 1 : 0;
    if (maxDist > 0 && levenshteinDistance(userNorm, candNorm) <= maxDist) {
      return { isCorrect: true, isTypoAccepted: true, matchedExpected: cand };
    }
  }

  return { isCorrect: false, isTypoAccepted: false, matchedExpected: candidates[0] };
}

export interface CharHighlightPart {
  text: string;
  highlight: boolean;
}

export interface TextTrafficLightResult {
  status: "green" | "yellow" | "red";
  matchedExpected: string;
  parts?: CharHighlightPart[];
}

/**
 * Finds a single-edit typo (substitution, adjacent transposition, extra char, or missing char)
 * for words strictly longer than 3 characters, returning highlight parts over the user's own text
 * WITHOUT revealing the missing/correct letter.
 */
function findSingleTypoHighlight(userWord: string, expectedWord: string): CharHighlightPart[] | null {
  if (expectedWord.length <= 3) return null;
  if (userWord === expectedWord) return null;

  const uLen = userWord.length;
  const eLen = expectedWord.length;

  // 1. Same length: single substitution OR single adjacent transposition
  if (uLen === eLen) {
    const diffs: number[] = [];
    for (let i = 0; i < uLen; i++) {
      if (userWord[i] !== expectedWord[i]) diffs.push(i);
    }
    if (diffs.length === 1) {
      const idx = diffs[0];
      const parts: CharHighlightPart[] = [];
      if (idx > 0) parts.push({ text: userWord.slice(0, idx), highlight: false });
      parts.push({ text: userWord[idx], highlight: true });
      if (idx + 1 < uLen) parts.push({ text: userWord.slice(idx + 1), highlight: false });
      return parts;
    }
    if (
      diffs.length === 2 &&
      diffs[1] === diffs[0] + 1 &&
      userWord[diffs[0]] === expectedWord[diffs[1]] &&
      userWord[diffs[1]] === expectedWord[diffs[0]]
    ) {
      const idx = diffs[0];
      const parts: CharHighlightPart[] = [];
      if (idx > 0) parts.push({ text: userWord.slice(0, idx), highlight: false });
      parts.push({ text: userWord.slice(idx, idx + 2), highlight: true });
      if (idx + 2 < uLen) parts.push({ text: userWord.slice(idx + 2), highlight: false });
      return parts;
    }
    return null;
  }

  // 2. One extra character in userWord
  if (uLen === eLen + 1) {
    let i = 0;
    while (i < eLen && userWord[i] === expectedWord[i]) i++;
    if (userWord.slice(i + 1) === expectedWord.slice(i)) {
      const parts: CharHighlightPart[] = [];
      if (i > 0) parts.push({ text: userWord.slice(0, i), highlight: false });
      parts.push({ text: userWord[i], highlight: true });
      if (i + 1 < uLen) parts.push({ text: userWord.slice(i + 1), highlight: false });
      return parts;
    }
    return null;
  }

  // 3. One missing character in userWord
  if (uLen + 1 === eLen) {
    let i = 0;
    while (i < uLen && userWord[i] === expectedWord[i]) i++;
    if (userWord.slice(i) === expectedWord.slice(i + 1)) {
      const parts: CharHighlightPart[] = [];
      if (i > 0) parts.push({ text: userWord.slice(0, i), highlight: false });
      parts.push({ text: "·", highlight: true });
      if (i < uLen) parts.push({ text: userWord.slice(i), highlight: false });
      return parts;
    }
    return null;
  }

  return null;
}

/**
 * Traffic-light evaluator for written answers:
 * - green: exact normalized match
 * - yellow: single typo in a word of length > 3 (gives the learner a self-correction chance)
 * - red: wrong or multiple mistakes
 */
export function evaluateTrafficLightText(
  userInput: string,
  expectedRaw: string,
): TextTrafficLightResult {
  const userNorm = normalizeLoose(userInput);
  const candidates = expectedRaw
    .split(/[|/;]/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (!userNorm || candidates.length === 0) {
    return { status: "red", matchedExpected: candidates[0] || expectedRaw };
  }

  // 1. Exact match -> green (hyphen == space, so "sama sama" == "sama-sama")
  for (const cand of candidates) {
    if (normalizeLoose(cand) === userNorm || equalIgnoringSeparators(userInput, cand)) {
      return { status: "green", matchedExpected: cand };
    }
  }

  // 2. Single-typo near miss (yellow)
  const userWords = userNorm.split(" ");
  for (const cand of candidates) {
    const candNorm = normalizeLoose(cand);
    const candWords = candNorm.split(" ");
    if (userWords.length !== candWords.length) continue;

    if (userWords.length === 1) {
      const parts = findSingleTypoHighlight(userWords[0], candWords[0]);
      if (parts) {
        return { status: "yellow", matchedExpected: cand, parts };
      }
      continue;
    }

    // Multi-word phrase: allow yellow if all words match except exactly 1 word (>3 chars) with 1 typo
    let mismatchedIdx = -1;
    let mismatchCount = 0;
    for (let i = 0; i < userWords.length; i++) {
      if (userWords[i] !== candWords[i]) {
        mismatchCount += 1;
        mismatchedIdx = i;
      }
    }
    if (mismatchCount === 1 && mismatchedIdx >= 0) {
      const wordParts = findSingleTypoHighlight(
        userWords[mismatchedIdx],
        candWords[mismatchedIdx],
      );
      if (wordParts) {
        const fullParts: CharHighlightPart[] = [];
        for (let i = 0; i < userWords.length; i++) {
          if (i > 0) fullParts.push({ text: " ", highlight: false });
          if (i === mismatchedIdx) {
            fullParts.push(...wordParts);
          } else {
            fullParts.push({ text: userWords[i], highlight: false });
          }
        }
        return { status: "yellow", matchedExpected: cand, parts: fullParts };
      }
    }
  }

  return { status: "red", matchedExpected: candidates[0] };
}

export type BuildNearMissKind = "reorder" | "wrong_token" | "missing_or_extra";

export interface BuildTrafficLightResult {
  status: "green" | "yellow" | "red";
  matchedExpected: string;
  nearMissKind?: BuildNearMissKind;
  yellowPositions: number[];
}

/**
 * Traffic-light evaluator for Word-Bank Phrase Builder exercises:
 * - green: exact token sequence match
 * - yellow: all words right but wrong order, OR 1 wrong/extra/missing word
 * - red: 2+ mistakes
 */
export function evaluateTrafficLightBuild(
  selectedTokens: string[],
  expectedRaw: string,
): BuildTrafficLightResult {
  const userNorm = selectedTokens.map((t) => normalizeAnswer(t)).filter(Boolean);
  const candidates = expectedRaw
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);

  if (userNorm.length === 0 || candidates.length === 0) {
    return { status: "red", matchedExpected: candidates[0] || expectedRaw, yellowPositions: [] };
  }

  const candList = candidates.map((cand) => ({
    cand,
    tokens: normalizeAnswer(cand).split(" ").filter(Boolean),
  }));

  // 1. Exact match -> green
  for (const { cand, tokens } of candList) {
    if (
      userNorm.length === tokens.length &&
      userNorm.every((tok, idx) => tok === tokens[idx])
    ) {
      return { status: "green", matchedExpected: cand, yellowPositions: [] };
    }
  }

  // 2. All words right, just wrong order -> yellow (reorder)
  for (const { cand, tokens } of candList) {
    if (userNorm.length === tokens.length && tokens.length >= 2) {
      const sortedU = [...userNorm].sort();
      const sortedE = [...tokens].sort();
      if (sortedU.every((t, i) => t === sortedE[i])) {
        const yellowPositions = userNorm
          .map((t, i) => (t !== tokens[i] ? i : -1))
          .filter((i) => i >= 0);
        return {
          status: "yellow",
          matchedExpected: cand,
          nearMissKind: "reorder",
          yellowPositions,
        };
      }
    }
  }

  // 3. Exactly 1 wrong token at same length -> yellow (wrong_token)
  for (const { cand, tokens } of candList) {
    if (userNorm.length === tokens.length && tokens.length >= 2) {
      const diffs = userNorm
        .map((t, i) => (t !== tokens[i] ? i : -1))
        .filter((i) => i >= 0);
      if (diffs.length === 1) {
        return {
          status: "yellow",
          matchedExpected: cand,
          nearMissKind: "wrong_token",
          yellowPositions: diffs,
        };
      }
    }
  }

  // 4. Exactly 1 extra token inserted -> yellow (highlight the extra token)
  for (const { cand, tokens } of candList) {
    if (userNorm.length === tokens.length + 1 && tokens.length >= 2) {
      for (let skip = 0; skip < userNorm.length; skip++) {
        const without = [...userNorm.slice(0, skip), ...userNorm.slice(skip + 1)];
        if (without.every((t, i) => t === tokens[i])) {
          return {
            status: "yellow",
            matchedExpected: cand,
            nearMissKind: "wrong_token",
            yellowPositions: [skip],
          };
        }
      }
    }
  }

  // 5. Exactly 1 missing token (all chosen tokens appear in correct relative order) -> yellow
  for (const { cand, tokens } of candList) {
    if (userNorm.length + 1 === tokens.length && userNorm.length >= 1) {
      let ui = 0;
      for (let ei = 0; ei < tokens.length && ui < userNorm.length; ei++) {
        if (userNorm[ui] === tokens[ei]) ui++;
      }
      if (ui === userNorm.length) {
        return {
          status: "yellow",
          matchedExpected: cand,
          nearMissKind: "missing_or_extra",
          yellowPositions: [],
        };
      }
    }
  }

  return { status: "red", matchedExpected: candidates[0], yellowPositions: [] };
}
