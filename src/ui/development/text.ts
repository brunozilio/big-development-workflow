import { host } from "./host.ts";
import { translate, type T, type Vars } from "./words.ts";

export { interpolate, plural, tableOf, translate, type T, type Vars } from "./words.ts";

export const current: T = (key, vars) => translate(host.language(), key, vars);

export function useT(): T {
  const language = host.useLanguage();
  return host.React.useCallback((key: string, vars?: Vars) => translate(language, key, vars), [language]);
}
