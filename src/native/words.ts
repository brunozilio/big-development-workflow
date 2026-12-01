import { TEXT, interpolate, type Vars } from "../ui/development/words.ts";

export type Words = { en: string; pt: string; es: string };

export const words = (en: string, pt: string, es: string): Words => ({ en, pt, es });

export const said = (key: string, vars?: Vars): Words => ({
  en: interpolate(TEXT.en[key] ?? key, vars),
  pt: interpolate(TEXT["pt-BR"][key] ?? key, vars),
  es: interpolate(TEXT.es[key] ?? key, vars),
});
