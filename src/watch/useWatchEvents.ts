import type { UnlistenFn } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import { onWatchBatch, onWatchNotice, onWatchState } from "../api";
import type { WatchBatchEvent, WatchNoticeEvent, WatchStateEvent } from "./types";

export interface WatchHandlers {
  onState: (s: WatchStateEvent) => void;
  onBatch: (b: WatchBatchEvent) => void;
  onNotice: (n: WatchNoticeEvent) => void;
}

/** Escucha los eventos del hilo de la vigilancia mientras la app está montada (con la ventana minimizada o en la bandeja, también). */
export function useWatchEvents(handlers: WatchHandlers): void {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    let gone = false;
    // `Promise.resolve`: fuera de Tauri (o con un doble que no responde) la escucha no existe y no debe romper la interfaz.
    const subs: Promise<UnlistenFn | undefined>[] = [
      Promise.resolve(onWatchState((s) => !gone && ref.current.onState(s))),
      Promise.resolve(onWatchBatch((b) => !gone && ref.current.onBatch(b))),
      Promise.resolve(onWatchNotice((n) => !gone && ref.current.onNotice(n))),
    ];
    return () => {
      gone = true;
      subs.forEach((p) => void p.then((un) => un?.()).catch(() => undefined));
    };
  }, []);
}
