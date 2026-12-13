//! Lectura con reintento de archivos bloqueados transitoriamente (P5).
//!
//! Decisiones:
//! - `is_transient_lock` reconoce solo `ERROR_SHARING_VIOLATION` (32) y `ERROR_LOCK_VIOLATION` (33),
//!   que son inequívocos. `ERROR_ACCESS_DENIED` (5) es ambiguo (permisos reales, carpeta, solo lectura):
//!   solo se trata como transitorio con `is_transient_lock_for` / `with_retry_path`, que comprueban que
//!   la ruta existe, es un archivo y no es de solo lectura por atributo.
//! - `NotFound`, `PermissionDenied` genuino y cualquier otro error no se reintentan.
//! - Cancelación durante la espera: se devuelve el **último error de bloqueo** (no `Interrupted`), porque
//!   quien cancela ya conoce su cancelación y conserva el motivo real; no se duerme más ni se reintenta.
//! - Fuera de Windows ningún error se considera bloqueo transitorio.

use std::io;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

/// Esperas por defecto entre reintentos (3 reintentos tras el primer intento).
pub const LOCK_BACKOFF: [Duration; 3] = [Duration::from_millis(150), Duration::from_millis(400), Duration::from_millis(900)];

/// Tope de espera acumulada por análisis.
pub const WAIT_CAP: Duration = Duration::from_secs(30);

const CHUNK: Duration = Duration::from_millis(25);

const SHARING_VIOLATION: i32 = 32;
const LOCK_VIOLATION: i32 = 33;
const ACCESS_DENIED: i32 = 5;

/// Bloqueo transitorio inequívoco (sharing/lock violation de Windows).
pub fn is_transient_lock(e: &io::Error) -> bool {
    cfg!(windows) && matches!(e.raw_os_error(), Some(SHARING_VIOLATION | LOCK_VIOLATION))
}

/// Como `is_transient_lock`, y además `ACCESS_DENIED` cuando `path` es un archivo existente no de solo lectura.
pub fn is_transient_lock_for(e: &io::Error, path: &Path) -> bool {
    if is_transient_lock(e) {
        return true;
    }
    cfg!(windows)
        && e.raw_os_error() == Some(ACCESS_DENIED)
        && std::fs::metadata(path).is_ok_and(|m| m.is_file() && !m.permissions().readonly())
}

/// Presupuesto de espera acumulada, compartible entre hilos (`Arc<WaitBudget>`).
#[derive(Debug)]
pub struct WaitBudget {
    remaining_ms: AtomicU64,
}

impl WaitBudget {
    pub fn new(total: Duration) -> Self {
        Self { remaining_ms: AtomicU64::new(u64::try_from(total.as_millis()).unwrap_or(u64::MAX)) }
    }

    /// Presupuesto estándar de 30 s.
    pub fn standard() -> Self {
        Self::new(WAIT_CAP)
    }

    /// Reserva `d` si cabe; `false` (sin descontar) si no.
    fn try_take(&self, d: Duration) -> bool {
        let need = u64::try_from(d.as_millis()).unwrap_or(u64::MAX);
        let mut cur = self.remaining_ms.load(Ordering::Acquire);
        loop {
            let Some(next) = cur.checked_sub(need) else { return false };
            match self.remaining_ms.compare_exchange_weak(cur, next, Ordering::AcqRel, Ordering::Acquire) {
                Ok(_) => return true,
                Err(actual) => cur = actual,
            }
        }
    }

    pub fn remaining(&self) -> Duration {
        Duration::from_millis(self.remaining_ms.load(Ordering::Acquire))
    }
}

fn cancelled(cancel: Option<&AtomicBool>) -> bool {
    cancel.is_some_and(|c| c.load(Ordering::Relaxed))
}

/// Núcleo común. `classify` decide si un error es reintentable.
fn run<T>(
    attempts: &[Duration],
    cancel: Option<&AtomicBool>,
    budget: Option<&WaitBudget>,
    classify: &dyn Fn(&io::Error) -> bool,
    sleep: &mut dyn FnMut(Duration),
    mut f: impl FnMut() -> io::Result<T>,
) -> io::Result<T> {
    let mut idx = 0;
    loop {
        let err = match f() {
            Ok(v) => return Ok(v),
            Err(e) => e,
        };
        let Some(&wait) = attempts.get(idx) else { return Err(err) };
        if !classify(&err) || cancelled(cancel) || budget.is_some_and(|b| !b.try_take(wait)) {
            return Err(err);
        }
        sleep(wait);
        if cancelled(cancel) {
            return Err(err);
        }
        idx += 1;
    }
}

/// Espera real en trozos pequeños que comprueban `cancel`.
fn real_sleep(cancel: Option<&AtomicBool>) -> impl FnMut(Duration) + '_ {
    move |d| {
        let mut left = d;
        while !left.is_zero() && !cancelled(cancel) {
            let step = left.min(CHUNK);
            std::thread::sleep(step);
            left -= step;
        }
    }
}

/// Reintenta `f` ante bloqueos transitorios con las esperas de `attempts`; sueño inyectable.
pub fn with_retry_sleep<T>(
    attempts: &[Duration],
    cancel: Option<&AtomicBool>,
    sleep: &mut dyn FnMut(Duration),
    f: impl FnMut() -> io::Result<T>,
) -> io::Result<T> {
    run(attempts, cancel, None, &is_transient_lock, sleep, f)
}

/// Reintenta `f` ante bloqueos transitorios durmiendo de verdad (cancelable).
pub fn with_retry<T>(attempts: &[Duration], cancel: Option<&AtomicBool>, f: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    run(attempts, cancel, None, &is_transient_lock, &mut real_sleep(cancel), f)
}

/// Como `with_retry`, tratando también `ACCESS_DENIED` sobre `path` (ver `is_transient_lock_for`).
pub fn with_retry_path<T>(
    path: &Path,
    attempts: &[Duration],
    cancel: Option<&AtomicBool>,
    f: impl FnMut() -> io::Result<T>,
) -> io::Result<T> {
    run(attempts, cancel, None, &|e| is_transient_lock_for(e, path), &mut real_sleep(cancel), f)
}

/// Como `with_retry_path` pero descontando cada espera de `budget`; agotado, no reintenta.
pub fn with_retry_budget<T>(
    path: &Path,
    attempts: &[Duration],
    cancel: Option<&AtomicBool>,
    budget: &WaitBudget,
    f: impl FnMut() -> io::Result<T>,
) -> io::Result<T> {
    run(attempts, cancel, Some(budget), &|e| is_transient_lock_for(e, path), &mut real_sleep(cancel), f)
}

/// Variante con presupuesto y sueño inyectable (pruebas).
pub fn with_retry_budget_sleep<T>(
    attempts: &[Duration],
    cancel: Option<&AtomicBool>,
    budget: &WaitBudget,
    sleep: &mut dyn FnMut(Duration),
    f: impl FnMut() -> io::Result<T>,
) -> io::Result<T> {
    run(attempts, cancel, Some(budget), &is_transient_lock, sleep, f)
}

/// Abre `path` para lectura reintentando bloqueos transitorios (150, 400 y 900 ms), con presupuesto de espera opcional.
/// Un error que no es un bloqueo (no existe, permisos reales…) vuelve de inmediato.
pub fn open_read(path: &Path, cancel: Option<&AtomicBool>, budget: Option<&WaitBudget>) -> io::Result<std::fs::File> {
    match budget {
        Some(b) => with_retry_budget(path, &LOCK_BACKOFF, cancel, b, || std::fs::File::open(path)),
        None => with_retry_path(path, &LOCK_BACKOFF, cancel, || std::fs::File::open(path)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    #[cfg(windows)]
    fn locked() -> io::Error {
        io::Error::from_raw_os_error(32)
    }

    #[cfg(windows)]
    #[test]
    fn se_recupera_tras_dos_bloqueos() {
        let n = Cell::new(0);
        let slept = RefCell::new(vec![]);
        let r = with_retry_sleep(&LOCK_BACKOFF, None, &mut |d| slept.borrow_mut().push(d), || {
            n.set(n.get() + 1);
            if n.get() <= 2 {
                Err(locked())
            } else {
                Ok(7)
            }
        });
        assert_eq!(r.unwrap(), 7);
        assert_eq!(*slept.borrow(), vec![ms(150), ms(400)]);
    }

    #[cfg(windows)]
    #[test]
    fn falla_siempre_devuelve_ultimo_error_tras_tres_reintentos() {
        let n = Cell::new(0);
        let slept = RefCell::new(vec![]);
        let r: io::Result<()> = with_retry_sleep(&LOCK_BACKOFF, None, &mut |d| slept.borrow_mut().push(d), || {
            n.set(n.get() + 1);
            Err(locked())
        });
        assert_eq!(r.unwrap_err().raw_os_error(), Some(32));
        assert_eq!(n.get(), 4);
        assert_eq!(*slept.borrow(), vec![ms(150), ms(400), ms(900)]);
    }

    #[cfg(windows)]
    #[test]
    fn lock_violation_tambien_es_transitorio() {
        assert!(is_transient_lock(&io::Error::from_raw_os_error(33)));
    }

    #[test]
    fn no_reintenta_not_found_ni_otros() {
        for e in [io::Error::from(io::ErrorKind::NotFound), io::Error::from(io::ErrorKind::PermissionDenied), io::Error::other("x")] {
            let n = Cell::new(0);
            let kind = e.kind();
            let mut e = Some(e);
            let r: io::Result<()> = with_retry_sleep(&LOCK_BACKOFF, None, &mut |_| panic!("no debe dormir"), || {
                n.set(n.get() + 1);
                Err(e.take().unwrap())
            });
            assert_eq!(r.unwrap_err().kind(), kind);
            assert_eq!(n.get(), 1);
        }
    }

    #[cfg(windows)]
    #[test]
    fn cancelar_durante_la_espera_devuelve_el_ultimo_error_sin_mas_intentos() {
        let cancel = AtomicBool::new(false);
        let n = Cell::new(0);
        let r: io::Result<()> = with_retry_sleep(&LOCK_BACKOFF, Some(&cancel), &mut |_| cancel.store(true, Ordering::Relaxed), || {
            n.set(n.get() + 1);
            Err(locked())
        });
        assert_eq!(r.unwrap_err().raw_os_error(), Some(32));
        assert_eq!(n.get(), 1);
    }

    #[cfg(windows)]
    #[test]
    fn ya_cancelado_no_duerme() {
        let cancel = AtomicBool::new(true);
        let r: io::Result<()> = with_retry_sleep(&LOCK_BACKOFF, Some(&cancel), &mut |_| panic!("no debe dormir"), || Err(locked()));
        assert!(r.is_err());
    }

    #[cfg(windows)]
    #[test]
    fn presupuesto_agotado_no_reintenta() {
        let budget = WaitBudget::new(ms(500));
        let slept = RefCell::new(vec![]);
        let n = Cell::new(0);
        let r: io::Result<()> = with_retry_budget_sleep(&LOCK_BACKOFF, None, &budget, &mut |d| slept.borrow_mut().push(d), || {
            n.set(n.get() + 1);
            Err(locked())
        });
        assert!(r.is_err());
        // 150 cabe (quedan 350); 400 ya no cabe: se detiene sin descontar.
        assert_eq!(*slept.borrow(), vec![ms(150)]);
        assert_eq!(n.get(), 2);
        assert_eq!(budget.remaining(), ms(350));
        // Con 350 restantes, una espera de 400 tampoco cabe: un único intento.
        let n2 = Cell::new(0);
        let r2: io::Result<()> = with_retry_budget_sleep(&[ms(400)], None, &budget, &mut |_| panic!("sin presupuesto"), || {
            n2.set(n2.get() + 1);
            Err(locked())
        });
        assert!(r2.is_err());
        assert_eq!(n2.get(), 1);
    }

    #[test]
    fn el_presupuesto_estandar_es_de_30_segundos() {
        assert_eq!(WaitBudget::standard().remaining(), Duration::from_secs(30));
    }

    #[test]
    fn acceso_denegado_solo_cuenta_en_archivo_existente_y_escribible() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.pdf");
        std::fs::write(&file, b"x").unwrap();
        let denied = || io::Error::from_raw_os_error(5);
        assert_eq!(is_transient_lock_for(&denied(), &file), cfg!(windows));
        assert!(!is_transient_lock_for(&denied(), &dir.path().join("no-existe.pdf")));
        assert!(!is_transient_lock_for(&denied(), dir.path()), "una carpeta no es un archivo bloqueado");
        let mut perms = std::fs::metadata(&file).unwrap().permissions();
        perms.set_readonly(true);
        std::fs::set_permissions(&file, perms).unwrap();
        assert!(!is_transient_lock_for(&denied(), &file), "solo lectura por atributo: denegación real");
        // Limpieza: quitar solo lectura para que tempdir pueda borrar.
        let mut perms = std::fs::metadata(&file).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        perms.set_readonly(false);
        std::fs::set_permissions(&file, perms).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn with_retry_path_reintenta_acceso_denegado_en_archivo_valido() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.pdf");
        std::fs::write(&file, b"x").unwrap();
        let n = Cell::new(0);
        let r = with_retry_path(&file, &[ms(1), ms(1)], None, || {
            n.set(n.get() + 1);
            if n.get() < 2 {
                Err(io::Error::from_raw_os_error(5))
            } else {
                Ok(())
            }
        });
        assert!(r.is_ok());
        assert_eq!(n.get(), 2);
    }

    #[cfg(windows)]
    #[test]
    fn archivo_bloqueado_de_verdad_se_abre_al_liberarse() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("lock.pdf");
        std::fs::write(&path, b"x").unwrap();
        let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(&path).unwrap();
        assert_eq!(std::fs::File::open(&path).unwrap_err().raw_os_error(), Some(32));
        let t = std::thread::spawn(move || {
            std::thread::sleep(ms(400));
            drop(held);
        });
        let r = with_retry(&LOCK_BACKOFF, None, || std::fs::File::open(&path));
        t.join().unwrap();
        assert!(r.is_ok(), "{r:?}");
    }
}
