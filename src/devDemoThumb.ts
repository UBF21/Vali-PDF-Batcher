import { rng } from "./devDemoPlan";

/** Miniatura con aspecto de factura, dibujada con canvas. */
export async function drawInvoice(name: string, width: number, locked: boolean): Promise<ArrayBuffer> {
  const w = Math.max(60, Math.round(width));
  const h = Math.round(w * 1.414);
  const canvas: OffscreenCanvas | HTMLCanvasElement = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
  const c = canvas.getContext("2d") as CanvasRenderingContext2D;
  const u = w / 100;
  c.fillStyle = "#fff";
  c.fillRect(0, 0, w, h);
  c.fillStyle = locked ? "#9ca3af" : "#1e3a8a";
  c.fillRect(0, 0, w, 14 * u);
  c.fillStyle = "#fff";
  c.font = `bold ${6 * u}px sans-serif`;
  c.fillText("FACTURA ELECTRÓNICA", 5 * u, 9 * u);
  c.fillStyle = "#111827";
  c.font = `bold ${5.2 * u}px sans-serif`;
  c.fillText(name.replace(/\.pdf$/i, "").slice(0, 26), 5 * u, 24 * u);
  c.fillStyle = "#6b7280";
  c.font = `${3.6 * u}px sans-serif`;
  c.fillText("RUC 20100010217 · Cliente demostración", 5 * u, 31 * u);
  if (locked) {
    c.fillStyle = "#374151";
    c.font = `bold ${9 * u}px sans-serif`;
    c.fillText("🔒 Protegido", 22 * u, h / 2);
  } else {
    for (let i = 0; i < 6; i++) {
      c.fillStyle = i % 2 ? "#f3f4f6" : "#e5e7eb";
      c.fillRect(5 * u, (38 + i * 6) * u, 90 * u, 4.4 * u);
      c.fillStyle = "#9ca3af";
      c.fillRect(7 * u, (39.4 + i * 6) * u, (30 + ((i * 17) % 40)) * u, 1.6 * u);
    }
    c.fillStyle = "#111827";
    c.font = `bold ${4.4 * u}px sans-serif`;
    c.fillText("TOTAL S/ 1,180.00", 5 * u, 84 * u);
    const rnd = rng([...name].reduce((s, ch) => s + ch.charCodeAt(0), 7));
    const q = 14;
    const cell = (20 * u) / q;
    for (let y = 0; y < q; y++) for (let x = 0; x < q; x++) if (rnd() > 0.5) c.fillRect(75 * u + x * cell, 70 * u + y * cell, cell, cell);
  }
  const blob: Blob = "convertToBlob" in canvas ? await canvas.convertToBlob({ type: "image/png" }) : await new Promise<Blob>((res) => (canvas as HTMLCanvasElement).toBlob((b) => res(b as Blob), "image/png"));
  return blob.arrayBuffer();
}

