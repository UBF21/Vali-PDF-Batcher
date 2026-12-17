//! Normalización del tamaño de página (spec F): cálculo PURO, sin E/S, de la matriz que lleva una página a un tamaño común.
//!
//! Convenciones: el espacio de usuario original de una página tiene su caja visible `V` (`CropBox` ∩ `MediaBox`) en
//! `[x0 y0 x1 y1]`; `/Rotate` (múltiplo de 90, sentido horario) y `/UserUnit` (1 unidad = `UserUnit` pt) se incorporan a la
//! matriz, de modo que la página nueva queda con `/Rotate 0`, `UserUnit` 1 y `MediaBox [0 0 tw th]`. Una matriz es
//! `[a b c d e f]` con `x' = a·x + c·y + e` e `y' = b·x + d·y + f` (la de `cm` del PDF).
use super::{FitMode, PageTarget};

pub const A4: (f64, f64) = (595.28, 841.89);
pub const LETTER: (f64, f64) = (612.0, 792.0);
/// Lado mínimo y máximo (pt) de una página aceptada: fuera de ahí el `MediaBox` sería degenerado o hostil (spec F §5).
pub const MIN_SIDE: f64 = 1.0;
pub const MAX_SIDE: f64 = 14_400.0;
/// `UserUnit` máximo aceptado (el PDF no fija tope; un valor mayor solo puede venir de un archivo hostil).
const MAX_USER_UNIT: f64 = 10_000.0;
/// Una página «ya cumple» si su escala difiere menos de esto de 1 (0,5 %) y su lado de menos de 1 pt del objetivo.
const SCALE_TOL: f64 = 0.005;
const SIZE_TOL: f64 = 1.0;

/// Por qué una página no se puede normalizar: son datos de entrada inválidos, nunca un fallo del programa.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GeomError {
    /// El tamaño objetivo no es finito o sale de `[MIN_SIDE, MAX_SIDE]`.
    BadTarget,
    /// Una caja no tiene cuatro números finitos o su área es nula.
    BadBox,
    /// `/Rotate` no es múltiplo de 90.
    BadRotate,
    /// `/UserUnit` no es un número positivo razonable.
    BadUnit,
    /// El lado visible de la página sale de `[MIN_SIDE, MAX_SIDE]` pt.
    BadSize,
}

impl GeomError {
    /// Nombre del diagnóstico del catálogo (`engine.detail.<nombre>`): el texto se traduce, no viaja en español dentro del error.
    pub fn detail(self) -> &'static str {
        match self {
            Self::BadTarget => "normalizeBadTarget",
            Self::BadBox => "normalizeBadBox",
            Self::BadRotate => "normalizeBadRotate",
            Self::BadUnit => "normalizeBadUnit",
            Self::BadSize => "normalizeBadSize",
        }
    }
}

/// Rectángulo con las esquinas ordenadas (`x0 <= x1`, `y0 <= y1`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

impl Rect {
    /// Ordena las esquinas (el PDF admite cajas dadas en cualquier orden).
    pub fn from_corners(a: f64, b: f64, c: f64, d: f64) -> Self {
        Self { x0: a.min(c), y0: b.min(d), x1: a.max(c), y1: b.max(d) }
    }

    /// Cuatro números finitos; si no, `None`.
    pub fn from_values(v: &[f64]) -> Option<Self> {
        match v {
            [a, b, c, d] if v.iter().all(|n| n.is_finite()) => Some(Self::from_corners(*a, *b, *c, *d)),
            _ => None,
        }
    }

    pub fn width(&self) -> f64 {
        self.x1 - self.x0
    }

    pub fn height(&self) -> f64 {
        self.y1 - self.y0
    }

    /// Intersección con área positiva; `None` si no se tocan.
    pub fn intersect(&self, o: &Rect) -> Option<Rect> {
        let r = Rect { x0: self.x0.max(o.x0), y0: self.y0.max(o.y0), x1: self.x1.min(o.x1), y1: self.y1.min(o.y1) };
        (r.width() > 0.0 && r.height() > 0.0).then_some(r)
    }
}

/// Lo que hay que hacer con una página para dejarla en el tamaño objetivo.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Transform {
    /// Escala sobre los puntos reales de la página (ya sin contar `UserUnit`).
    pub scale: f64,
    /// Desplazamiento de centrado, en puntos de la página nueva (negativo al rellenar: el exceso queda fuera).
    pub dx: f64,
    pub dy: f64,
    /// Nuevo `MediaBox` = `[0 0 w h]`.
    pub media: (f64, f64),
    /// `/Rotate` de la página nueva: siempre 0 (la rotación va dentro de la matriz, así destinos y marcadores no cambian de sentido).
    pub rotate_out: i32,
    /// Giro horario total (0/90/180/270) que la matriz incorpora: el `/Rotate` original más 90 si se forzó vertical.
    pub turn: i32,
    /// Matriz espacio de usuario original → espacio de la página nueva (incluye `UserUnit`, giro, escala y centrado).
    pub matrix: [f64; 6],
    /// Recorte previo en coordenadas originales (`x y w h re W n`): evita enseñar en los márgenes lo que estaba fuera de la caja visible.
    pub clip: Option<Rect>,
}

/// Número en texto PDF: hasta 6 decimales sin ceros sobrantes y sin «-0».
pub fn num(v: f64) -> String {
    let s = format!("{v:.6}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s.is_empty() || s == "-0" {
        "0".to_owned()
    } else {
        s.to_owned()
    }
}

/// Tamaño vertical `(ancho, alto)` de un objetivo (`min`, `max`). `First` no tiene tamaño propio: lo da `first`.
pub fn resolve_target(target: PageTarget, first: Option<(f64, f64)>) -> Result<(f64, f64), GeomError> {
    let (w, h) = match target {
        PageTarget::A4 => A4,
        PageTarget::Letter => LETTER,
        PageTarget::First => first.ok_or(GeomError::BadTarget)?,
        PageTarget::Custom { w, h } => (w, h),
    };
    check_target((w, h))
}

/// Objetivo en vertical (`min`, `max`); error si no es finito o sale del rango.
pub fn check_target((w, h): (f64, f64)) -> Result<(f64, f64), GeomError> {
    let ok = |v: f64| v.is_finite() && (MIN_SIDE..=MAX_SIDE).contains(&v);
    if ok(w) && ok(h) {
        Ok((w.min(h), w.max(h)))
    } else {
        Err(GeomError::BadTarget)
    }
}

/// `/Rotate` reducido a 0/90/180/270; cualquier otro valor es inválido.
pub fn clean_rotate(rotate: i64) -> Result<i32, GeomError> {
    let r = rotate.rem_euclid(360);
    if r % 90 == 0 {
        i32::try_from(r).map_err(|_| GeomError::BadRotate)
    } else {
        Err(GeomError::BadRotate)
    }
}

/// Matriz espacio de usuario → espacio «mostrado» (origen abajo a la izquierda de la caja visible, ya girada `turn` grados horarios).
fn display_map(turn: i32, v: &Rect) -> [f64; 6] {
    let (w, h, x0, y0) = (v.width(), v.height(), v.x0, v.y0);
    match turn {
        0 => [1.0, 0.0, 0.0, 1.0, -x0, -y0],
        90 => [0.0, -1.0, 1.0, 0.0, -y0, x0 + w],
        180 => [-1.0, 0.0, 0.0, -1.0, x0 + w, y0 + h],
        _ => [0.0, 1.0, -1.0, 0.0, y0 + h, -x0],
    }
}

/// Lo que hay que hacer con una página (caja visible `visible`, `/Rotate`, `UserUnit`) para llevarla a `target`; `Ok(None)` si ya
/// cumple (sin giro ni UserUnit, escala 1 ± 0,5 % y mismo tamaño ± 1 pt: no se toca). `target` se toma en vertical (`min`, `max`);
/// con `keep_orientation` una página apaisada va a `(max, min)`, y sin ella («forzar vertical») se gira 90° para dejarla vertical.
pub fn transform(visible: Rect, rotate: i32, user_unit: f64, target: (f64, f64), mode: FitMode, keep_orientation: bool) -> Result<Option<Transform>, GeomError> {
    compute(visible, rotate, user_unit, target, mode, keep_orientation).map(|(t, complies)| (!complies).then_some(t))
}

/// Como `transform`, pero la página se trata aunque ya cumpla en tamaño (la que tiene una `CropBox` distinta de su `MediaBox`).
pub fn transform_forced(visible: Rect, rotate: i32, user_unit: f64, target: (f64, f64), mode: FitMode, keep_orientation: bool) -> Result<Transform, GeomError> {
    compute(visible, rotate, user_unit, target, mode, keep_orientation).map(|(t, _)| t)
}

/// Medidas de la página mostrada: lado visible en puntos tras `/Rotate` y `UserUnit`.
fn shown_size(visible: &Rect, rot: i32, user_unit: f64) -> Result<(f64, f64), GeomError> {
    let (w, h) = (visible.width(), visible.height());
    if !(w > 0.0 && h > 0.0) {
        return Err(GeomError::BadBox);
    }
    let (sw, sh) = if rot % 180 == 90 { (h * user_unit, w * user_unit) } else { (w * user_unit, h * user_unit) };
    let ok = |v: f64| v.is_finite() && (MIN_SIDE..=MAX_SIDE).contains(&v);
    if ok(sw) && ok(sh) {
        Ok((sw, sh))
    } else {
        Err(GeomError::BadSize)
    }
}

/// La transformación y si la página ya cumple (en cuyo caso `transform` la omite).
fn compute(visible: Rect, rotate: i32, user_unit: f64, target: (f64, f64), mode: FitMode, keep: bool) -> Result<(Transform, bool), GeomError> {
    let portrait = check_target(target)?;
    let rot = clean_rotate(i64::from(rotate))?;
    if !(user_unit.is_finite() && user_unit > 0.0 && user_unit <= MAX_USER_UNIT) {
        return Err(GeomError::BadUnit);
    }
    let (mut vw, mut vh) = shown_size(&visible, rot, user_unit)?;
    let mut turn = rot;
    if !keep && vw > vh {
        // Forzar vertical: se gira la página 90° (horario) dentro de la matriz.
        turn = (turn + 90) % 360;
        (vw, vh) = (vh, vw);
    }
    let (tw, th) = if keep && vw > vh { (portrait.1, portrait.0) } else { portrait };
    let s = match mode {
        FitMode::Fit => (tw / vw).min(th / vh),
        FitMode::Fill => (tw / vw).max(th / vh),
    };
    let complies = turn == 0 && (user_unit - 1.0).abs() < 1e-9 && (s - 1.0).abs() < SCALE_TOL && (vw - tw).abs() < SIZE_TOL && (vh - th).abs() < SIZE_TOL;
    let (dx, dy) = ((tw - vw * s) / 2.0, (th - vh * s) / 2.0);
    let k = s * user_unit;
    let d = display_map(turn, &visible);
    let matrix = [d[0] * k, d[1] * k, d[2] * k, d[3] * k, d[4] * k + dx, d[5] * k + dy];
    // Con márgenes (ajustar) el contenido que desbordaba la caja visible se vería: se recorta a ella.
    let clip = (dx > 0.01 || dy > 0.01).then_some(visible);
    Ok((Transform { scale: s, dx, dy, media: (tw, th), rotate_out: 0, turn, matrix, clip }, complies))
}

impl Transform {
    /// La matriz cruza los ejes (giro total de 90° o 270°): `x'` depende solo de `y` e `y'` solo de `x`.
    pub fn swaps_axes(&self) -> bool {
        self.turn % 180 == 90
    }

    /// Imagen del punto `(x, y)` del espacio original.
    pub fn point(&self, x: f64, y: f64) -> (f64, f64) {
        let m = &self.matrix;
        (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
    }

    /// Texto del flujo que se antepone a `/Contents`: `q <matriz> cm` y, si hay recorte, `x y w h re W n`.
    pub fn prefix_stream(&self, clip: Option<Rect>) -> String {
        let m: Vec<String> = self.matrix.iter().map(|v| num(*v)).collect();
        let mut s = format!("q {} cm\n", m.join(" "));
        if let Some(c) = clip.or(self.clip) {
            s.push_str(&format!("{} {} {} {} re W n\n", num(c.x0), num(c.y0), num(c.width()), num(c.height())));
        }
        s
    }
}

/// `/Rect` de una anotación tras la transformación: la caja que contiene las cuatro esquinas transformadas.
pub fn annot_rect(r: Rect, t: &Transform) -> Rect {
    let corners = [t.point(r.x0, r.y0), t.point(r.x1, r.y0), t.point(r.x0, r.y1), t.point(r.x1, r.y1)];
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for (x, y) in corners {
        (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
    }
    Rect { x0, y0, x1, y1 }
}

/// Lista plana de coordenadas `x y x y …` (`/QuadPoints`, `/Vertices`, `/L`) transformada punto a punto; `None` si no son pares.
pub fn map_points(values: &[f64], t: &Transform) -> Option<Vec<f64>> {
    if !values.len().is_multiple_of(2) {
        return None;
    }
    Some(values.chunks(2).flat_map(|p| {
        let (x, y) = t.point(p[0], p[1]);
        [x, y]
    }).collect())
}

/// `left`/`top` de un destino tras la transformación, con la MISMA matriz que el contenido. Con los dos presentes se transforma el
/// punto. Con uno solo (o ninguno) cada coordenada pertenece a un eje: sin giro de 90/270° sigue en su eje (`left` ↔ `x'`,
/// `top` ↔ `y'`); con él los ejes se cruzan y el `top` original pasa a ser el `left` nuevo (y al revés), así la posición que
/// señalaba el destino se conserva. `None` se queda en `None` (el visor mantiene esa coordenada).
pub fn xyz_dest(left: Option<f64>, top: Option<f64>, t: &Transform) -> (Option<f64>, Option<f64>) {
    let m = &t.matrix;
    match (left, top) {
        (Some(x), Some(y)) => {
            let (nx, ny) = t.point(x, y);
            (Some(nx), Some(ny))
        }
        _ if t.swaps_axes() => (top.map(|y| m[2] * y + m[4]), left.map(|x| m[1] * x + m[5])),
        _ => (left.map(|x| m[0] * x + m[4]), top.map(|y| m[3] * y + m[5])),
    }
}

#[cfg(test)]
#[path = "normalize_tests.rs"]
mod tests;
