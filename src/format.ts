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
