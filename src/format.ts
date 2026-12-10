/**
 * Excel evalúa como fórmula una celda que empieza por = + - @ (o tab/CR), aunque vaya entre comillas.
 * Los nombres de archivo y los mensajes del motor vienen de fuera, así que se les antepone `'`.
 */
const neutralize = (c: string): string => (/^[=+\-@\t\r]/.test(c) ? `'${c}` : c);

/** CSV con `;` como separador, el que espera Excel en configuración regional en español. */
export const toCsv = (rows: string[][]): string =>
  rows
    .map((r) => r.map((c) => `"${neutralize(c).replace(/"/g, '""')}"`).join(";"))
    .join("\r\n");

const UNITS = ["B", "KB", "MB", "GB"];

export function formatBytes(n: number): string {
  let v = n;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  const text = i === 0 ? String(Math.round(v)) : v.toFixed(1).replace(".", ",");
  return `${text} ${UNITS[i]}`;
}

export function formatPages(n: number): string {
  const num = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${num} ${n === 1 ? "pág" : "págs"}`;
}

export function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Fecha y hora locales en español a partir de segundos Unix; «—» si no se conoce (0). */
export function formatDate(seconds: number): string {
  if (!seconds) return "—";
  return new Date(seconds * 1000).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" });
}

/** «595 × 842 pt (A4)»: tamaño de página en puntos con su formato si se reconoció. */
export function formatPageSize(widthPt: number | null, heightPt: number | null, format: string | null): string {
  if (widthPt == null || heightPt == null) return "—";
  const size = `${Math.round(widthPt)} × ${Math.round(heightPt)} pt`;
  return format ? `${size} (${format})` : size;
}
