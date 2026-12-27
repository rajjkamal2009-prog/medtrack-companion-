export type LocaleCode =
  | "en"
  | "hi"
  | "mr"
  | "bn"
  | "te"
  | "ta"
  | "ml"
  | "kn"
  | "gu"
  | "pa"
  | "fr"
  | "ja";

export interface LocaleMeta {
  code: LocaleCode;
  label: string;
  nativeLabel: string;
  dir: "ltr" | "rtl";
}

export const DEFAULT_LOCALE: LocaleCode = "en";
export const LOCALE_STORAGE_KEY = "medtrack_locale";

export const SUPPORTED_LOCALES: Record&lt;LocaleCode, LocaleMeta&gt; = {
  en: { code: "en", label: "English", nativeLabel: "English", dir: "ltr" },
  hi: { code: "hi", label: "Hindi", nativeLabel: "हिन्दी", dir: "ltr" },
  mr: { code: "mr", label: "Marathi", nativeLabel: "मराठी", dir: "ltr" },
  bn: { code: "bn", label: "Bengali", nativeLabel: "বাংলা", dir: "ltr" },
  te: { code: "te", label: "Telugu", nativeLabel: "తెలుగు", dir: "ltr" },
  ta: { code: "ta", label: "Tamil", nativeLabel: "தமிழ்", dir: "ltr" },
  ml: { code: "ml", label: "Malayalam", nativeLabel: "മലയാളം", dir: "ltr" },
  kn: { code: "kn", label: "Kannada", nativeLabel: "ಕನ್ನಡ", dir: "ltr" },
  gu: { code: "gu", label: "Gujarati", nativeLabel: "ગુજરાતી", dir: "ltr" },
  pa: { code: "pa", label: "Punjabi", nativeLabel: "ਪੰਜਾਬੀ", dir: "ltr" },
  fr: { code: "fr", label: "French", nativeLabel: "Français", dir: "ltr" },
  ja: { code: "ja", label: "Japanese", nativeLabel: "日本語", dir: "ltr" },
};

export interface TranslationDictionary {
  app: { name: string; tagline: string };
  nav: { dashboard: string; medications: string; reminders: string; reports: string; settings: string };
  auth: { signIn: string; signOut: string; register: string };
  dashboard: { title: string; summary: string; upcomingDoses: string };
  medications: { title: string; add: string; dosage: string; frequency: string };
  reminders: { title: string; snooze: string; markTaken: string };
  reports: { title: string; exportPdf: string; adherence: string };
  settings: { title: string; language: string; theme: string };
  common: { save: string; cancel: string; loading: string; confirm: string };
  errors: { generic: string; network: string; unauthorized: string };
}

type DotPaths&lt;T, Prefix extends string = ""&gt; = {
  [K in keyof T &amp; string]: T[K] extends Record&lt;string, unknown&gt;
    ? DotPaths&lt;T[K], `${Prefix}${K}.${string &amp; ""}` extends never ? never : `${Prefix}${K}.${DotPaths&lt;T[K], ""&gt;}`&gt;
    : `${Prefix}${K}`;
}[keyof T &amp; string];

export type TranslationKey = DotPaths&lt;TranslationDictionary&gt;;

export function isLocaleCode(value: string): value is LocaleCode {
  return value in SUPPORTED_LOCALES;
}
