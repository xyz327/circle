import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Language } from "./types.ts";

/**
 * Minimal JSON-file i18n. Core locale strings live in ../i18n/<lang>.json.
 * Channels pass per-language dictionaries via the optional `channel` map.
 */

const I18N_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "i18n");

export type Dict = Record<string, string>;
export type TranslateParams = Record<string, string | number>;
export type Translate = (key: string, params?: TranslateParams) => string;

const cache = new Map<Language, Dict>();

function loadCore(lang: Language): Dict {
  const cached = cache.get(lang);
  if (cached) return cached;
  let dict: Dict = {};
  try {
    dict = JSON.parse(readFileSync(join(I18N_DIR, `${lang}.json`), "utf8")) as Dict;
  } catch {
    dict = {};
  }
  cache.set(lang, dict);
  return dict;
}

function mergeDicts(...dicts: Dict[]): Dict {
  return Object.assign({}, ...dicts);
}

function format(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_m, name: string) =>
    name in params ? String(params[name]) : `{${name}}`,
  );
}

/** Build a translator: core(lang)+channel(lang), falling back to core(en)+channel(en). */
export function createT(lang: Language, channel?: Partial<Record<Language, Dict>>): Translate {
  const primary = mergeDicts(loadCore(lang), channel?.[lang] ?? {});
  const fallback = mergeDicts(loadCore("en"), channel?.en ?? {});
  return (key, params) => format(primary[key] ?? fallback[key] ?? key, params);
}

/** Load a channel's own i18n/<lang>.json from a directory. */
export function loadDictFromDir(dir: string, lang: Language): Dict {
  try {
    return JSON.parse(readFileSync(join(dir, `${lang}.json`), "utf8")) as Dict;
  } catch {
    return {};
  }
}

/** Convenience: load zh+en dicts from a channel i18n directory. */
export function loadChannelDicts(dir: string): Partial<Record<Language, Dict>> {
  return {
    zh: loadDictFromDir(dir, "zh"),
    en: loadDictFromDir(dir, "en"),
  };
}
