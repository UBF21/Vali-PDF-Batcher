import { useCallback, useMemo, useState } from "react";
import type { DocInfo } from "../types";
import { buildSelection, groupKey, summarize, toRemove, type Criterion, type Summary } from "./groups";

export type CriterionKind = Criterion["kind"];

/**
 * Estado del panel de revisión: el criterio, la carpeta preferida y los ajustes manuales por grupo (que mandan sobre el criterio).
 * Todo se deriva de los grupos vivos (`groups`): si se quitan miembros con el panel abierto, los ajustes de rutas que ya no están se
 * ignoran y los grupos de menos de 2 miembros desaparecen.
 */
export function useDuplicateReview(groups: string[][], docs: DocInfo[]) {
  const [kind, setKind] = useState<CriterionKind>("first");
  const [folder, setFolder] = useState("");
  const [overrides, setOverrides] = useState<ReadonlyMap<string, string>>(new Map());

  const byPath = useMemo(() => new Map(docs.map((d) => [d.path, d])), [docs]);
  const docGroups = useMemo(() => groups.map((g) => g.flatMap((p) => byPath.get(p) ?? [])).filter((g) => g.length > 1), [groups, byPath]);

  const criterion = useMemo<Criterion>(() => (kind === "folder" ? { kind, folder } : { kind }), [kind, folder]);
  const keepers = useMemo(() => buildSelection(docGroups, criterion, overrides), [docGroups, criterion, overrides]);
  const summary: Summary = useMemo(() => summarize(docGroups, keepers), [docGroups, keepers]);
  const paths = useMemo(() => toRemove(docGroups, keepers), [docGroups, keepers]);

  /** Cambiar el criterio a «carpeta» sin carpeta elegida toma la primera que aparece. */
  const chooseKind = useCallback(
    (next: CriterionKind) => {
      setKind(next);
      if (next === "folder" && !folder && summary.folders[0]) setFolder(summary.folders[0]);
    },
    [folder, summary.folders],
  );

  /** El usuario marca otro documento a conservar en un grupo. */
  const keep = useCallback((key: string, path: string) => setOverrides((m) => new Map(m).set(key, path)), []);
  /** Descarta el ajuste manual de un grupo: vuelve a lo que dice el criterio. */
  const resetGroup = useCallback(
    (key: string) =>
      setOverrides((m) => {
        const n = new Map(m);
        n.delete(key);
        return n;
      }),
    [],
  );
  /** Descarta todos los ajustes manuales. */
  const resetAll = useCallback(() => setOverrides(new Map()), []);
  const adjusted = overrides.size > 0 && docGroups.some((g) => overrides.has(groupKey(g)));

  return { kind, folder, setFolder, chooseKind, docGroups, keepers, summary, paths, keep, resetGroup, resetAll, adjusted, overrides };
}
