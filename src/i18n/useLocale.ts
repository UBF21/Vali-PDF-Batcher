import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { asLocaleCode } from "./locale";
import { csvSeparatorFor, decimalFor, formatBytesFor, formatDateFor, formatIntFor } from "./format";
import type { Locale } from "./resources";

/** Formateadores atados a un idioma. */
export interface Formatters {
  bytes: (n: number) => string;
  int: (n: number) => string;
  date: (seconds: number) => string;
  csvSeparator: string;
  decimal: string;
}

export const formattersFor = (locale: Locale): Formatters => ({
  bytes: (n) => formatBytesFor(locale, n),
  int: (n) => formatIntFor(locale, n),
  date: (s) => formatDateFor(locale, s),
  csvSeparator: csvSeparatorFor(locale),
  decimal: decimalFor(locale),
});

/**
 * `t` traduce, `locale` es el idioma activo y `fmt` formatea números y fechas en ese idioma. Todo componente que pinte
 * texto lo usa (o `useTranslation`): así se repinta al cambiar el idioma, también los envueltos en `memo`.
 */
export function useLocale() {
  const { t, i18n } = useTranslation();
  const locale = asLocaleCode(i18n.resolvedLanguage ?? i18n.language);
  const fmt = useMemo(() => formattersFor(locale), [locale]);
  return { t, locale, fmt };
}
