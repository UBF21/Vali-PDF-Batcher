import i18next from "i18next";
import { describeError } from "./errors";
// Cola de miniaturas del frontend (spec §5.15): pide al motor la primera página de cada documento visible con
// concurrencia limitada, permite cancelar lo que sale de vista antes de que empiece y recuerda lo ya resuelto.
// La contraseña (solo de documentos que el usuario desbloqueó en esta sesión) viaja al motor pero NO entra en la clave.

export interface ThumbRequest {
  path: string;
  /** Ancho en píxeles de la imagen que se pide. */
  width: number;
  /** Tamaño y fecha del archivo cuando se analizó: si cambian, es otra miniatura. */
  size: number;
  modified: number;
  password?: string;
  /** Página (desde 1) en vez de la primera: la hoja de páginas en blanco. Ausente = la primera página (la miniatura del documento). */
  page?: number;
  /** Menor = antes. La cola atiende primero lo más cercano al centro de la pantalla; sin valor cuenta 0 (FIFO entre iguales). */
  priority?: number;
}

/** Por qué una petición no dio imagen: cancelada por quien la pidió, o fallo del motor. */
export interface ThumbError {
  cancelled: boolean;
  message: string;
}

export interface ThumbHandle {
  /** URL de la imagen (blob). Se rechaza con un `ThumbError`. */
  promise: Promise<string>;
  cancel: () => void;
}

export interface ThumbServiceOptions {
  /** Cuántas miniaturas se piden al motor a la vez. */
  concurrency?: number;
  /** Cuántas imágenes se guardan en memoria; las más antiguas se liberan. */
  maxCached?: number;
  makeUrl?: (png: ArrayBuffer) => string;
  revokeUrl?: (url: string) => void;
}

/** Clave de memoria: nunca incluye la contraseña, solo si había (así no queda rastro de ella en ninguna estructura). */
export function thumbKey(r: ThumbRequest): string {
  return [r.path, r.width, r.size, r.modified, r.password ? "p" : "-", r.page ?? ""].join("|");
}

interface Job {
  req: ThumbRequest;
  key: string;
  refs: number;
  started: boolean;
  priority: number;
  promise: Promise<string>;
  resolve: (url: string) => void;
  reject: (e: ThumbError) => void;
}

const cancelled = (): ThumbError => ({ cancelled: true, message: i18next.t("data.cancelled") });
const messageOf = (e: unknown): string => describeError(e);

export function createThumbService(fetcher: (r: ThumbRequest) => Promise<ArrayBuffer>, options: ThumbServiceOptions = {}) {
  const { concurrency = 3, maxCached = 400 } = options;
  const makeUrl = options.makeUrl ?? ((png: ArrayBuffer) => URL.createObjectURL(new Blob([png], { type: "image/png" })));
  const revokeUrl = options.revokeUrl ?? ((u: string) => URL.revokeObjectURL(u));
  const cache = new Map<string, string>();
  const failed = new Map<string, string>();
  const inflight = new Map<string, Job>();
  const queue: Job[] = [];
  let running = 0;

  const remember = (key: string, url: string) => {
    cache.set(key, url);
    while (cache.size > maxCached) {
      const oldest = cache.keys().next().value as string;
      revokeUrl(cache.get(oldest)!);
      cache.delete(oldest);
    }
  };

  /** Posición del trabajo de menor prioridad (el más antiguo entre iguales). */
  const nextIndex = (): number => {
    let best = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i]!.priority < queue[best]!.priority) best = i;
    return best;
  };

  const pump = () => {
    while (running < concurrency && queue.length > 0) {
      const job = queue.splice(nextIndex(), 1)[0]!;
      job.started = true;
      running++;
      new Promise<ArrayBuffer>((resolve) => resolve(fetcher(job.req)))
        .then((png) => {
          const url = makeUrl(png);
          remember(job.key, url);
          job.resolve(url);
        })
        .catch((e: unknown) => {
          const message = messageOf(e);
          failed.set(job.key, message);
          job.reject({ cancelled: false, message });
        })
        .finally(() => {
          running--;
          inflight.delete(job.key);
          pump();
        });
    }
  };

  const newJob = (req: ThumbRequest, key: string): Job => {
    let resolve!: (url: string) => void;
    let reject!: (e: ThumbError) => void;
    const promise = new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    promise.catch(() => undefined); // nadie más obligado a escuchar: sin avisos de «rechazo no gestionado»
    return { req, key, refs: 0, started: false, priority: req.priority ?? 0, promise, resolve, reject };
  };

  function request(req: ThumbRequest): ThumbHandle {
    const key = thumbKey(req);
    const hit = cache.get(key);
    if (hit !== undefined) {
      cache.delete(key); // se vuelve a insertar: es la más reciente
      cache.set(key, hit);
      return { promise: Promise.resolve(hit), cancel: () => undefined };
    }
    const failure = failed.get(key);
    if (failure !== undefined) {
      const promise = Promise.reject<string>({ cancelled: false, message: failure } satisfies ThumbError);
      promise.catch(() => undefined);
      return { promise, cancel: () => undefined };
    }
    let job = inflight.get(key);
    if (!job) {
      job = newJob(req, key);
      inflight.set(key, job);
      queue.push(job);
    } else if (!job.started) job.priority = Math.min(job.priority, req.priority ?? 0);
    const mine = job;
    mine.refs++;
    let settled = false;
    let rejectMine!: (e: ThumbError) => void;
    const promise = new Promise<string>((res, rej) => {
      rejectMine = rej;
      mine.promise.then(
        (u) => {
          settled = true;
          res(u);
        },
        (e: ThumbError) => {
          settled = true;
          rej(e);
        },
      );
    });
    promise.catch(() => undefined);
    pump();
    return {
      promise,
      cancel: () => {
        if (settled) return;
        settled = true;
        rejectMine(cancelled());
        mine.refs--;
        if (mine.refs <= 0 && !mine.started) {
          queue.splice(queue.indexOf(mine), 1);
          inflight.delete(mine.key);
        }
      },
    };
  }

  return { request };
}
