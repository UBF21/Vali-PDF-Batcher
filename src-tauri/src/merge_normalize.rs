//! Paso «normalizar el tamaño de página» de un lote (spec F): el tamaño de la primera página del lote ORIGINAL (decisión F3, para
//! que todas las partes de un re-corte por peso coincidan) y la llamada al motor sobre el `.part`. Es un hijo de `merge`: usa su `Run`.
use super::{LotJob, Run};
use crate::engine::{normalize, Detail, EngineError, NormalizeSpec, PageTarget, PdfMerger, Secret};

/// Tamaño visible en pt (ancho, alto) de la primera página que aporta el lote: la primera de su primer documento, o la primera de su
/// primer rango (una pieza del modo dividir). Solo cajas, vía PDFium (el segundo motor); sin él no se puede saber.
fn first_page_size(job: &LotJob, merger: &dyn PdfMerger) -> Result<(f64, f64), EngineError> {
    let fail = || EngineError::Io(Detail::new("normalizeFirstSize"));
    let (reader, input) = (merger.verify_reader().ok_or_else(fail)?, job.inputs.first().ok_or_else(fail)?);
    let page = usize::try_from(input.ranges.first().map_or(1, |r| r.from)).unwrap_or(1).max(1);
    let password = input.password.as_ref().map(Secret::expose);
    let (w, h) = if page == 1 {
        let info = reader.page_info(&input.path, password)?;
        (info.width_pt, info.height_pt)
    } else {
        *reader.page_sizes(&input.path, password)?.get(page - 1).ok_or_else(fail)?
    };
    Ok((f64::from(w), f64::from(h)))
}

/// Al empezar a sellar un lote: si se pide «la primera página», se lee su tamaño una sola vez (`None` si no hace falta).
pub(super) fn fix_first_page(spec: Option<&NormalizeSpec>, job: &LotJob, merger: &dyn PdfMerger) -> Option<Result<(f64, f64), EngineError>> {
    spec.filter(|s| s.target == PageTarget::First).map(|_| first_page_size(job, merger))
}

/// La normalización pedida ya concreta (`Custom` en vertical, sin «primera página» por resolver) y el tamaño objetivo en vertical (el de
/// la hoja índice). Falla si «la primera página» no se pudo leer o el tamaño no es válido.
pub(super) fn concrete(run: &Run, spec: &NormalizeSpec) -> Result<(NormalizeSpec, (f64, f64)), EngineError> {
    let first = run.first_page.clone().transpose()?;
    let size = normalize::resolve_target(spec.target, first).map_err(|e| EngineError::Corrupt(Detail::new(e.detail())))?;
    Ok((NormalizeSpec { target: PageTarget::Custom { w: size.0, h: size.1 }, ..*spec }, size))
}

#[cfg(test)]
#[path = "merge_normalize_tests.rs"]
mod tests;
