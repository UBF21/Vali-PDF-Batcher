import i18next from "i18next";
import { useCallback } from "react";
import { DEFAULT_HISTORY_LIMIT, addEntry, parseHistory, serializeHistory, upsertEntry, type HistoryData, type HistoryEntry } from "./history";
import { useVersionedStore } from "./useVersionedStore";

const EMPTY: HistoryData = { entries: [], limit: DEFAULT_HISTORY_LIMIT };
const MAX_LIMIT = 5000;

/** Adapta `parseHistory` a la forma {datos, aviso} del almacén. */
function parse(raw: unknown) {
  const { issue, ...data } = parseHistory(raw);
  return { data, issue };
}

/** Historial de ejecuciones (spec §5.17) en el almacén `history`, con límite configurable (por defecto 200). */
export function useHistory() {
  const store = useVersionedStore<HistoryData>({ name: "history", label: i18next.t("data.storeHistory"), parse, serialize: serializeHistory, empty: EMPTY });
  const { change } = store;

  const add = useCallback((entry: HistoryEntry) => change((d) => ({ ...d, entries: addEntry(d.entries, entry, d.limit) })), [change]);
  /** Actualiza la entrada de una corrida reintentada (o la agrega si ya no está). */
  const upsert = useCallback((entry: HistoryEntry) => change((d) => ({ ...d, entries: upsertEntry(d.entries, entry, d.limit) })), [change]);
  const remove = useCallback((id: string) => change((d) => ({ ...d, entries: d.entries.filter((e) => e.id !== id) })), [change]);
  const clear = useCallback(() => change((d) => ({ ...d, entries: [] })), [change]);
  /** Cambia el límite y recorta de inmediato las más antiguas; un valor que no es un entero de 1 a 5000 se ignora. */
  const setLimit = useCallback(
    (limit: number) => {
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return;
      change((d) => ({ limit, entries: d.entries.slice(0, limit) }));
    },
    [change],
  );

  return { entries: store.data.entries, limit: store.data.limit, ready: store.ready, issue: store.issue, add, upsert, remove, clear, setLimit };
}
export type History = ReturnType<typeof useHistory>;
