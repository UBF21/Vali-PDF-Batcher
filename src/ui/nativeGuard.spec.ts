import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanSource } from "./nativeGuard";

const srcDir = path.resolve(__dirname, "..");

/**
 * Excepciones justificadas (ruta relativa a src/ -> motivo). Lista corta a proposito: una entrada nueva exige un motivo real.
 * No entran aqui `<form>` (contenedor semantico sin aspecto), `<img>` de miniaturas (contenido renderizado del PDF, no un icono)
 * ni el `<svg>` del anillo de progreso de RunLotCard: la guarda no los busca.
 */
const EXCEPTIONS: Record<string, string> = {};

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

const rel = (f: string) => path.relative(srcDir, f).split(path.sep).join("/");

describe("scanSource: detecta lo nativo y acepta lo correcto", () => {
  it("detecta controles nativos, progressbar a mano, title= de tooltip, glifos y dialogos del navegador", () => {
    const bad = [
      `<button onClick={f}>x</button>`,
      `<input type="text" />`,
      `<select><option/></select>`,
      `<textarea />`,
      `<label htmlFor="a">x</label>`,
      `<dialog open />`,
      `<details><summary>x</summary></details>`,
      `<progress value={1} />`,
      `<div role="progressbar" aria-valuenow={3} />`,
      `<span title="consejo">x</span>`,
      `<Button title={t("a")}>x</Button>`,
      `<span\n  className="a"\n  title={x}\n>y</span>`,
      `<span>✓ listo</span>`,
      `<span>×</span>`,
      `<span>🙂</span>`,
      `if (window.confirm("seguro?")) go();`,
      `alert("hola");`,
      `<div onClick={go}>x</div>`,
      `<a href="#">x</a>`,
    ];
    for (const src of bad) expect(scanSource(src).length, src).toBeGreaterThan(0);
  });

  it("acepta componentes de shadcn, props title de componentes propios, separadores tipograficos y comentarios", () => {
    const good = [
      `<Button type="button" variant="ghost">x</Button>`,
      `<Label htmlFor="a">x</Label>`,
      `<Progress value={3} aria-labelledby="l" />`,
      `<PageHeader title={t("a")} subtitle="x" />`,
      `<ConfirmDialog open title={t("a")} description="b" />`,
      `<Hint label="consejo"><Button>x</Button></Hint>`,
      `<TextTip tip="ruta completa" className="truncate">nombre</TextTip>`,
      `<span>{a} · {b}…</span>`,
      `// <button> en un comentario y title="x"`,
      `/* <input /> */ const x = 1;`,
      `const [state, setState] = useState<Record<string, boolean>>({});`,
      `<form onSubmit={f}><Input /></form>`,
      `<img src={url} alt="" />`,
      `const confirm = () => 1; confirm();`,
    ];
    for (const src of good) expect(scanSource(src), src).toEqual([]);
  });

  it("informa de la regla y de la linea", () => {
    const hits = scanSource(`const a = 1;\n<button>x</button>`);
    expect(hits).toEqual([{ rule: "native <button>", line: 2, text: "<button>x</button>" }]);
  });
});

describe("la interfaz real no tiene controles ni tooltips nativos", () => {
  const files = walk(srcDir).filter((f) => f.endsWith(".tsx") && !/\.spec\.tsx$/.test(f) && !rel(f).startsWith("components/ui/"));

  it("escanea los archivos de la interfaz", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("ningun archivo (salvo las excepciones) usa elementos nativos en la interfaz", () => {
    const report = files
      .filter((f) => !(rel(f) in EXCEPTIONS))
      .flatMap((f) => scanSource(fs.readFileSync(f, "utf8")).map((h) => `${rel(f)}:${h.line} ${h.rule} -> ${h.text}`));
    expect(report).toEqual([]);
  });

  it("cada excepcion sigue haciendo falta (si se arregla, se borra de la lista)", () => {
    for (const [file, why] of Object.entries(EXCEPTIONS)) {
      expect(why.length).toBeGreaterThan(10);
      const f = path.join(srcDir, file);
      expect(fs.existsSync(f), file).toBe(true);
      expect(scanSource(fs.readFileSync(f, "utf8")).length, `${file} ya esta limpio: quita la excepcion`).toBeGreaterThan(0);
    }
  });
});
