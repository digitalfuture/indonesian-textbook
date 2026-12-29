import { computed } from "vue";
import { useLanguageStore } from "../stores/language";
import { vocabulary } from "../data/vocabulary";
import { vocabularyRu } from "../data/vocabularyRu";
import {
  thematicDictionariesId,
  thematicDictionariesRu,
} from "../data/thematicVocabulary";
import type { DictionaryWord } from "../utils/types";

function buildFullDictionary(
  baseWords: DictionaryWord[],
  targetLang: string,
): DictionaryWord[] {
  const thematicThemes =
    targetLang === "id" ? thematicDictionariesId : thematicDictionariesRu;
  const seen = new Set(
    baseWords.flatMap((w) =>
      w.word
        .split(/[/,]/)
        .map((s) => s.replace(/\([^)]*\)/g, "").trim().toLowerCase())
        .filter(Boolean),
    ),
  );

  const extra: DictionaryWord[] = [];
  let syntheticId = -10000;
  for (const theme of thematicThemes) {
    for (const tw of theme.words) {
      const norm = tw.word.replace(/\([^)]*\)/g, "").trim().toLowerCase();
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      extra.push({
        id: syntheticId--,
        word: tw.word,
        pronunciation: tw.pronunciation || "",
        translation: tw.translation,
        category: "noun",
        frequency: 0,
        examples: tw.example ? [tw.example] : [],
        lessonIds: [],
      });
    }
  }

  return [...baseWords, ...extra];
}

const fullDictionaryId = buildFullDictionary(vocabulary, "id");
const fullDictionaryRu = buildFullDictionary(vocabularyRu, "ru");

export function useVocabulary() {
  const langStore = useLanguageStore();

  const currentVocabulary = computed(() =>
    langStore.targetLang === "id" ? vocabulary : vocabularyRu,
  );

  const fullDictionary = computed(() =>
    langStore.targetLang === "id" ? fullDictionaryId : fullDictionaryRu,
  );

  function getWordById(id: number) {
    return currentVocabulary.value.find((w) => w.id === id) || null;
  }

  function getRelatedWords(word: { id: number; relatedWords?: number[] }) {
    if (!word.relatedWords) return [];
    return word.relatedWords
      .map((id) => getWordById(id))
      .filter(Boolean) as typeof currentVocabulary.value;
  }

  return {
    vocabulary: currentVocabulary,
    fullDictionary,
    getWordById,
    getRelatedWords,
  };
}
