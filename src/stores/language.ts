import { defineStore } from "pinia";
import { ref } from "vue";
import { useRouter } from "vue-router";

export function mapThematicThemeId(theme: string, nextTarget: string): string {
  if (nextTarget === "ru") {
    if (theme === "dishes_id") return "dishes_ru";
    return theme.endsWith("_ru") ? theme : `${theme}_ru`;
  }
  if (theme === "dishes_ru") return "dishes_id";
  return theme.endsWith("_ru") ? theme.slice(0, -3) : theme;
}

export const useLanguageStore = defineStore("language", () => {
  const interfaceLang = ref("ru");
  const targetLang = ref("id");

  const router = useRouter();

  function init(pathInterface: string, pathTarget: string) {
    const valid = ["ru", "id"];
    interfaceLang.value = valid.includes(pathInterface) ? pathInterface : "ru";
    targetLang.value = valid.includes(pathTarget) ? pathTarget : "id";
  }

  async function setInterface(lang: "ru" | "id") {
    interfaceLang.value = lang;
    await navigate();
  }

  async function setTarget(lang: "ru" | "id") {
    targetLang.value = lang;
    await navigate();
  }

  async function setLanguages(iface: "ru" | "id", target: "ru" | "id") {
    interfaceLang.value = iface;
    targetLang.value = target;
    await navigate();
  }

  async function navigate() {
    const current = router.currentRoute.value;
    const segments = current.path.split("/").filter(Boolean);
    const rest = segments.slice(2).join("/");
    const path = `/${interfaceLang.value}/${targetLang.value}${rest ? "/" + rest : ""}`;

    const nextQuery = { ...current.query };
    if (typeof nextQuery.theme === "string" && nextQuery.theme) {
      nextQuery.theme = mapThematicThemeId(nextQuery.theme, targetLang.value);
    }

    await router.push({
      path,
      query: nextQuery,
      hash: current.hash || undefined,
    });
  }

  return {
    interfaceLang,
    targetLang,
    init,
    setInterface,
    setTarget,
    setLanguages,
  };
});
