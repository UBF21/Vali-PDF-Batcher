//! Estimación del tiempo de unión ANTES de pulsar Unir (spec §13, «Documento enorme: advertencia de tiempo»). Es un modelo lineal por
//! lote calibrado con qpdf real en esta máquina (`tests/tiempo_union_real.rs`, que imprime lo medido junto a lo estimado y falla si se
//! separan más de 3 veces): cada lote arranca qpdf dos veces (unir y contar páginas), abre cada archivo de entrada y copia sus páginas y
//! sus bytes. No cuenta los pasos opcionales (normalizar, verificación estándar o completa, cifrar, hoja índice): con ellos tarda más.
use crate::models::Lot;

// Calibración (2026-12-17, qpdf 12.4.3, Windows 11, mediana de 3 uniones de un lote con verificación rápida):
//   1 archivo de 3000 páginas sintéticas (0,8 MiB) ........ 0,93 s
//   400 archivos sintéticos de 1 página (0,2 MiB) .......... 1,63 s
//   1 escaneo de 1 página con una imagen de 115,4 MiB ...... 3,62 s
//   200 facturas reales de 1 página (10,0 MiB) ............. 2,89 s
// Ajuste: el escaneo fija el coste por MiB (≈ 30 ms), el documento largo el de la página (≈ 0,3 ms) y el coste por archivo se toma
// entre el sintético (≈ 3,6 ms) y el de las facturas reales (≈ 12 ms), más cerca de las reales: 8 ms. Con estos valores lo estimado
// queda entre 0,5 y 1,4 veces lo medido en los cuatro casos (el sintético sobreestima: el aviso peca de prudente).

/// Coste fijo por lote (dos procesos de qpdf, renombrar y sellar), en milisegundos.
pub const LOT_MS: u64 = 90;
/// Coste por archivo de entrada (abrirlo, leer su tabla de objetos, revalidar tamaño y fecha), en microsegundos.
pub const DOC_US: u64 = 8_000;
/// Coste por página copiada, en microsegundos.
pub const PAGE_US: u64 = 300;
/// Coste por MiB leído y escrito, en microsegundos.
pub const MIB_US: u64 = 30_000;

const MIB: u64 = 1024 * 1024;

/// Milisegundos estimados de un lote.
pub fn lot_ms(docs: u64, pages: u64, bytes: u64) -> u64 {
    // En u128 no desborda ni con los máximos de u64.
    let us = u128::from(docs) * u128::from(DOC_US) + u128::from(pages) * u128::from(PAGE_US) + u128::from(bytes) * u128::from(MIB_US) / u128::from(MIB);
    u64::try_from(us / 1000).unwrap_or(u64::MAX).saturating_add(LOT_MS)
}

/// Segundos estimados de unir todo el plan (redondeo hacia arriba; 0 sin lotes).
pub fn plan_seconds(lots: &[Lot]) -> u32 {
    let ms = lots.iter().fold(0u64, |acc, l| acc.saturating_add(lot_ms(l.docs.len() as u64, u64::from(l.pages), l.est_bytes)));
    u32::try_from(ms.div_ceil(1000)).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lot(docs: usize, pages: u32, est_bytes: u64) -> Lot {
        Lot { n: 1, docs: (0..docs).collect(), pages, est_bytes, exceeds: false, advanced: Vec::new() }
    }

    #[test]
    fn a_lot_costs_its_fixed_part_plus_files_pages_and_bytes() {
        assert_eq!(lot_ms(0, 0, 0), LOT_MS);
        assert_eq!(lot_ms(1, 0, 0), LOT_MS + DOC_US / 1000);
        assert_eq!(lot_ms(0, 1000, 0), LOT_MS + 1000 * PAGE_US / 1000);
        assert_eq!(lot_ms(0, 0, 100 * MIB), LOT_MS + 100 * MIB_US / 1000);
        // Medio MiB cuenta la mitad (no se redondea a MiB enteros).
        assert_eq!(lot_ms(0, 0, MIB / 2), LOT_MS + MIB_US / 2000);
    }

    #[test]
    fn the_plan_adds_its_lots_and_rounds_up_to_whole_seconds() {
        assert_eq!(plan_seconds(&[]), 0);
        assert_eq!(plan_seconds(&[lot(1, 1, 1)]), 1, "un lote pequeño es «menos de un segundo» → 1");
        let two = [lot(10, 50, 5 * MIB), lot(10, 50, 5 * MIB)];
        let ms = 2 * lot_ms(10, 50, 5 * MIB);
        assert_eq!(u64::from(plan_seconds(&two)), ms.div_ceil(1000));
    }

    #[test]
    fn absurd_sizes_saturate_instead_of_overflowing() {
        assert_eq!(lot_ms(u64::MAX, u64::MAX, u64::MAX), u64::MAX);
        assert_eq!(plan_seconds(&[lot(1, u32::MAX, u64::MAX), lot(1, u32::MAX, u64::MAX)]), u32::MAX);
    }

    #[test]
    fn grows_monotonically_with_each_input() {
        let base = lot_ms(10, 300, 20 * MIB);
        assert!(lot_ms(11, 300, 20 * MIB) > base && lot_ms(10, 400, 20 * MIB) > base && lot_ms(10, 300, 30 * MIB) > base);
    }
}
