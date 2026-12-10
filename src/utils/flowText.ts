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

/**
 * Finds the most relevant single grammar keyPoint for the given target word/phrase tokens.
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
    let score = 0;
    for (const term of cleanTerms) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, "iu");
      if (re.test(kp)) {
        // Longer / more specific terms score higher than tiny particles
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
