// @vitest-environment jsdom
// Las pantallas de historial, perfiles, ajustes, menú lateral, visor, paleta y bienvenida salen en inglés, sin español residual.
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "./i18n";
import { spanishResidue } from "./i18n/residue";
import { MockIO } from "./ioMock";
import { buildEntry } from "./history";
import { DEFAULT_SETTINGS, type DocInfo, type DocumentDetails, type Finished } from "./types";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarProvider } from "@/components/ui/sidebar";

const mocked = vi.hoisted(() => ({ thumbnail: vi.fn(), documentDetails: vi.fn(), revealPath: vi.fn(), openPath: vi.fn() }));
vi.mock("./api", () => ({ api: mocked }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "dark", setTheme: vi.fn() }) }));

import { AppSidebar } from "./Sidebar";
import { DocPreview } from "./DocPreview";
import { HistoryView } from "./HistoryView";
import { Onboarding } from "./Onboarding";
import { ProfilesView } from "./ProfilesView";
import { SettingsView } from "./SettingsView";
import { allProfiles, defaultRules, validateName } from "./profiles";
import { summarizeRules } from "./profileSummary";
import { extrasSummary, limitsSummary, orderSummary, outputSummary } from "./rulesSummary";
import { paletteCommands } from "./paletteCommands";
import { CommandPalette } from "./CommandPalette";
import { DocsView } from "./DocsView";
import { resetThumbService } from "./thumbs";

const details: DocumentDetails = { pages: 2, pageWidthPt: 842, pageHeightPt: 595, pageFormat: "A4", pdfVersion: "1.7", encrypted: true, encryption: "AES-256", locked: true, problem: null, size: 1536, modified: 1_700_000_000, title: "Report", author: "Ann" };
const doc = (name: string, status: DocInfo["status"] = "ok"): DocInfo => ({ path: `C:/in/${name}`, name, size: 1536, pages: status === "ok" ? 2 : null, status, modified: 7 });

beforeEach(() => {
  changeLanguage("en");
  MockIO.install();
  resetThumbService();
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => undefined;
  mocked.thumbnail.mockReset().mockResolvedValue(new Uint8Array([1]).buffer);
  mocked.documentDetails.mockReset().mockResolvedValue(details);
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const finished: Finished = {
  results: [
    { n: 1, file: "C:/o/L1.pdf", pages: 12, bytes: 2048, status: "sealed", error: null, docs: [{ name: "a", path: "p", pages: 12, startPage: 1, endPage: 12, size: 1 }] },
    { n: 2, file: null, pages: 0, bytes: 0, status: "failed", error: "texto guardado", errorMsg: { code: "engine.merge.pageMismatch", params: { expected: "3", written: "2" } }, docs: [] },
  ],
  cancelled: false,
  error: null,
  reports: { dir: "C:/o", files: [{ kind: "report", path: "C:/o/Reporte_1.csv" }], errors: [] },
};
const entry = buildEntry(finished, {
  id: "x",
  startedAt: 1_700_000_000_000,
  durationMs: 65_000,
  settings: { ...DEFAULT_SETTINGS, destination: "C:/o" },
  profile: { id: "default", name: "Predeterminado", modified: true },
  leftOut: [{ path: "C:/in/p.pdf", name: "p.pdf", status: "needsPassword" }],
});

describe("pantallas en inglés (sin español residual)", () => {
  it("historial: lista y detalle, con el perfil de fábrica en inglés", () => {
    render(
      <TooltipProvider>
        <HistoryView entries={[entry]} limit={200} issue={null} onRemove={vi.fn()} onClear={vi.fn()} onSetLimit={vi.fn()} />
      </TooltipProvider>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "History" })).toBeTruthy();
    expect(screen.getAllByText("Default (modified)").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2 batches · 1 document · 12 pages/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Clear history" })).toBeTruthy();
    expect(spanishResidue()).toEqual([]);
  });

  it("el motivo del fallo guardado con código se vuelve a traducir al idioma actual", () => {
    render(
      <TooltipProvider>
        <HistoryView entries={[entry]} limit={200} issue={null} onRemove={vi.fn()} onClear={vi.fn()} onSetLimit={vi.fn()} />
      </TooltipProvider>,
    );
    expect(screen.queryByText("texto guardado")).toBeNull();
    expect(screen.getByText(/3 pages/)).toBeTruthy();
  });

  it("historial vacío", () => {
    render(<HistoryView entries={[]} limit={200} issue={null} onRemove={vi.fn()} onClear={vi.fn()} onSetLimit={vi.fn()} />);
    expect(screen.getByText("No merges logged yet")).toBeTruthy();
    expect(spanishResidue()).toEqual([]);
  });

  it("perfiles: «Predeterminado» se muestra «Default», se reserva en ambos idiomas y el resumen está en inglés", () => {
    const all = allProfiles([]);
    render(
      <TooltipProvider>
        <ProfilesView
          profiles={{ user: [], all, active: all[0]!, ready: true, issue: null, create: vi.fn(() => null), rename: vi.fn(() => null), duplicate: vi.fn(), remove: vi.fn(), updateRules: vi.fn(), setActive: vi.fn() }}
          current={defaultRules()}
          running={false}
          onApply={vi.fn()}
        />
      </TooltipProvider>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Default" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Profile rules" })).toBeTruthy();
    expect(validateName("Predeterminado", [])).toBe("A profile with that name already exists.");
    expect(validateName("default", [])).toBe("A profile with that name already exists.");
    expect(spanishResidue()).toEqual([]);
  });

  it("ajustes", () => {
    render(<SettingsView settings={DEFAULT_SETTINGS} onPatch={vi.fn()} history={{ limit: 200, entries: [], clear: vi.fn(), setLimit: vi.fn() }} onShowWelcome={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Include subfolders" })).toBeTruthy();
    expect(spanishResidue()).toEqual([]);
  });

  it("menú lateral", () => {
    render(
      <TooltipProvider>
        <SidebarProvider open>
          <AppSidebar view="batch" onNavigate={vi.fn()} running historyCount={3} />
        </SidebarProvider>
      </TooltipProvider>,
    );
    expect(screen.getByRole("navigation", { name: "Sections" })).toBeTruthy();
    expect(screen.getByText("Merging…")).toBeTruthy();
    expect(screen.getByLabelText("3 saved")).toBeTruthy();
    expect(spanishResidue()).toEqual([]);
  });

  it("bienvenida: los tres pasos", async () => {
    const user = userEvent.setup();
    render(<Onboarding open destination="" onPickDestination={vi.fn()} onFinish={vi.fn()} />);
    expect(screen.getByText("Step 1 of 3")).toBeTruthy();
    expect(spanishResidue()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(spanishResidue()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("button", { name: "Try with an example" })).toBeTruthy();
    expect(spanishResidue()).toEqual([]);
  });

  it("visor ampliado con detalles y pestañas", async () => {
    const user = userEvent.setup();
    const d = doc("a.pdf");
    render(
      <DocPreview
        docs={[d, doc("b.pdf")]}
        target={{ path: d.path, details: true }}
        onTarget={vi.fn()}
        onClose={vi.fn()}
        passwordFor={() => undefined}
        placementFor={() => ({ lot: 3, order: 2, inLot: 4, startPage: 5, endPage: 6, opensLot: true, closesLot: true })}
        isDuplicate={() => true}
      />,
    );
    const panel = await screen.findByRole("region", { name: "Details of a.pdf" });
    await within(panel).findByText("Landscape");
    expect(within(panel).getByText("1,536 bytes")).toBeTruthy();
    await user.click(within(panel).getByRole("tab", { name: "Security" }));
    expect(within(panel).getByText("Yes · AES-256 · password required")).toBeTruthy();
    await user.click(within(panel).getByRole("tab", { name: "Batch" }));
    expect(within(panel).getByText("2 of 4")).toBeTruthy();
    expect(screen.getByText("Sealed in Batch 3")).toBeTruthy();
    expect(spanishResidue()).toEqual([]);
  });

  it("paleta de comandos y resúmenes de reglas", () => {
    const labels = paletteCommands({ navigate: vi.fn(), onTheme: vi.fn(), toggleSidebar: vi.fn(), addPaths: vi.fn(), showWelcome: vi.fn(), onLanguage: vi.fn() }).map((c) => c.label);
    expect(labels).toContain("Go to Batches");
    expect(labels).toContain("Theme: Dark");
    expect(labels).toContain("Show the welcome tour");
    render(<CommandPalette open onOpenChange={vi.fn()} commands={[{ id: "a", label: "Go to Help", run: vi.fn() }]} />);
    expect(screen.getByPlaceholderText("Type an action…")).toBeTruthy();
    expect(spanishResidue()).toEqual([]);
    const s = { ...DEFAULT_SETTINGS, maxPages: 30, maxBytes: 5 * 1048576, slackPercent: 8, descending: true, recutByWeight: false };
    expect(limitsSummary(s)).toBe("30 pages · 5 MB (+8 %) · no re-split");
    expect(orderSummary(s)).toBe("Natural ↓ · no duplicate check");
    expect(outputSummary({ ...s, template: "" })).toBe("one folder · no name · originals untouched");
    expect(extrasSummary({ ...DEFAULT_SETTINGS, bookmarks: false, indexSheet: false, lotMetadata: false, summary: false })).toBe("none enabled");
    const rules = summarizeRules({ ...defaultRules(), maxBytes: 1.5 * 1048576, descending: true, recutByWeight: false });
    expect(rules.find((r) => r.label === "Size per batch")?.value).toBe("1.5 MB (5 % margin)");
    expect(rules.find((r) => r.label === "Order")?.value).toBe("Natural, descending");
  });

  it("la ayuda (encabezado y botones) sale en inglés", () => {
    render(<DocsView onShowWelcome={vi.fn()} onTrySample={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 1, name: "Help" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show the welcome tour" })).toBeTruthy();
  });
});
