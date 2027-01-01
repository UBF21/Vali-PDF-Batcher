import { useCallback, useEffect, useRef, useState } from "react";
import i18next from "i18next";
import { toast } from "sonner";
import { api } from "./api";
import { describeError } from "./errors";
import { guardedSave, reportLoadFailure } from "./storeBackup";
import type { StoreIssue } from "./versioned";

export interface Parsed<T> {
  data: T;
  issue: StoreIssue;
}
interface Config<T> {
  /** Almacén del backend (history.json, profiles.json). */
  name: "history" | "profiles";
  /** Cómo se llama en los avisos («el historial», «los perfiles»), ya traducido al idioma actual. */
  label: string;
  parse: (raw: unknown) => Parsed<T>;
  serialize: (data: T) => unknown;
  empty: T;
}

/** Carga el almacén al montar sin lanzar nunca: un archivo ilegible arranca vacío y marcado como dañado. */
function useLoad<T>(cfg: Config<T>, apply: (p: Parsed<T>) => void): boolean {
  const [ready, setReady] = useState(false);
  const { name } = cfg;
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(() => {
    let alive = true;
    const done = (p: Parsed<T>) => alive && applyRef.current(p);
    api
      .loadStore<unknown>(name)
      .then((raw) => done(cfgRef.current.parse(raw)))
      .catch((e) => {
        reportLoadFailure(cfgRef.current.label, e);
        done({ data: cfgRef.current.parse(null).data, issue: "corrupt" });
      })
      .finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [name]);
  return ready;
}

/**
 * Datos persistentes con esquema versionado: cada cambio parte de lo último aplicado y se guarda aparte; si guardar
 * falla solo se avisa (no bloquea nada). Los datos de una versión futura se leen pero no se sobrescriben.
 */
export function useVersionedStore<T>(cfg: Config<T>) {
  const [data, setData] = useState<T>(cfg.empty);
  const [issue, setIssue] = useState<StoreIssue>(null);
  const latest = useRef(cfg.empty);
  const issueRef = useRef<StoreIssue>(null);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  const ready = useLoad(cfg, (p) => {
    latest.current = p.data;
    issueRef.current = p.issue;
    setData(p.data);
    setIssue(p.issue);
  });

  const change = useCallback((edit: (prev: T) => T) => {
    const next = edit(latest.current);
    latest.current = next;
    setData(next);
    if (issueRef.current === "future") return;
    const { name, label, serialize } = cfgRef.current;
    guardedSave(name, issueRef.current, () => api.saveStore(name, serialize(next))).catch((e) => toast.error(i18next.t("app.saveFailed", { what: label, error: describeError(e) })));
  }, []);
  /** Lo último aplicado (para validar sin esperar al siguiente pintado). */
  const peek = useCallback(() => latest.current, []);
  return { data, ready, issue, change, peek };
}
