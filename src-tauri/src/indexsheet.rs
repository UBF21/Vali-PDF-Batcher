//! Hoja índice de un lote (spec §5.7): una tabla de contenidos (documento -> página de inicio en el lote) que se
//! antepone al PDF unido. Aquí solo se GENERA el PDF del índice; anteponerlo y desplazar marcadores es cosa del motor
//! y de `merge`.
//!
//! Cada página lleva el título «Índice» / «Contents» (en el idioma del lote; «(continuación)» desde la segunda), el nombre del
//! lote, los encabezados de columna (documento / página) y una línea por documento.
//!
//! El PDF usa Helvetica con codificación WinAnsi (Latin-1 + algunos signos): los acentos y la «ñ» salen bien; un
//! carácter que no existe en esa codificación se imprime como «?». Los paréntesis y las barras invertidas de los
//! nombres se escapan.

use crate::i18n::{Locale, Msg};

/// Líneas de documentos que caben en una página del índice.
pub const LINES_PER_PAGE: usize = 40;
/// Largo máximo de un nombre en la hoja; el resto se recorta con «...» para no invadir la columna de páginas.
pub const MAX_NAME_CHARS: usize = 78;

#[derive(Clone, Debug, PartialEq)]
pub struct IndexSheet {
    /// Nombre del lote: va bajo el título en cada página (es un dato, no se traduce).
    pub title: String,
    /// (documento, página de inicio dentro del PDF unido, ya contando la propia hoja índice).
    pub entries: Vec<(String, u32)>,
    /// Idioma del título («Índice» / «Contents»), de los encabezados de columna y de «continuación».
    pub locale: Locale,
    /// Tamaño `(ancho, alto)` en pt de la hoja cuando el lote normaliza el tamaño de página (spec F); `None` = A4 de siempre. La hoja se
    /// escala (sin deformar) y se centra si el tamaño difiere de A4.
    pub page: Option<(f64, f64)>,
}

/// Páginas que ocupa un índice de `entries` documentos (al menos una).
pub fn page_count(entries: usize) -> u32 {
    u32::try_from(entries.div_ceil(LINES_PER_PAGE).max(1)).unwrap_or(u32::MAX)
}

/// Byte WinAnsi (cp1252) de un carácter, o `None` si esa codificación no lo tiene.
fn winansi(c: char) -> Option<u8> {
    Some(match c {
        ' '..='~' | '\u{A0}'..='\u{FF}' => c as u8,
        '€' => 0x80,
        '‚' => 0x82,
        'ƒ' => 0x83,
        '„' => 0x84,
        '…' => 0x85,
        '†' => 0x86,
        '‡' => 0x87,
        'ˆ' => 0x88,
        '‰' => 0x89,
        'Š' => 0x8A,
        '‹' => 0x8B,
        'Œ' => 0x8C,
        'Ž' => 0x8E,
        '‘' => 0x91,
        '’' => 0x92,
        '“' => 0x93,
        '”' => 0x94,
        '•' => 0x95,
        '–' => 0x96,
        '—' => 0x97,
        '˜' => 0x98,
        '™' => 0x99,
        'š' => 0x9A,
        '›' => 0x9B,
        'œ' => 0x9C,
        'ž' => 0x9E,
        'Ÿ' => 0x9F,
        _ => return None,
    })
}

/// Texto como cadena literal de PDF (sin los paréntesis exteriores), en bytes WinAnsi y con `(`, `)` y la barra
/// invertida escapados. Los caracteres de control (saltos de línea, tabuladores) se vuelven espacios; lo que WinAnsi
/// no tiene, «?».
pub fn pdf_string(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len());
    for c in text.chars() {
        let byte = if c.is_control() { b' ' } else { winansi(c).unwrap_or(b'?') };
        if matches!(byte, b'(' | b')' | b'\\') {
            out.push(b'\\');
        }
        out.push(byte);
    }
    out
}

/// Recorta un nombre a `MAX_NAME_CHARS` caracteres con «...» al final.
fn fit(name: &str) -> String {
    if name.chars().count() <= MAX_NAME_CHARS {
        return name.to_owned();
    }
    let head: String = name.chars().take(MAX_NAME_CHARS - 3).collect();
    format!("{head}...")
}

/// `BT … ET` que escribe `text` con la fuente de tamaño `size` en (x, y).
fn text_at(out: &mut Vec<u8>, size: u32, x: f64, y: f64, text: &str) {
    out.extend_from_slice(format!("BT /F1 {size} Tf {x:.1} {y:.1} Td (").as_bytes());
    out.extend_from_slice(&pdf_string(text));
    out.extend_from_slice(b") Tj ET\n");
}

/// `(MediaBox, antes, después)` de cada página de la hoja: A4 de siempre, o el tamaño pedido con el contenido (diseñado para 595x842)
/// escalado a `k` y centrado. Con A4 (diferencia de escala < 0,5 %) el contenido no se toca.
fn page_frame(size: Option<(f64, f64)>) -> (String, String, String) {
    let Some((w, h)) = size.filter(|(w, h)| w.is_finite() && h.is_finite() && *w >= 1.0 && *h >= 1.0) else {
        return ("[0 0 595 842]".to_owned(), String::new(), String::new());
    };
    let media = format!("[0 0 {} {}]", crate::engine::normalize::num(w), crate::engine::normalize::num(h));
    let k = (w / 595.0).min(h / 842.0);
    if (k - 1.0).abs() < 0.005 {
        return (media, String::new(), String::new());
    }
    let (dx, dy) = ((w - 595.0 * k) / 2.0, (h - 842.0 * k) / 2.0);
    let n = crate::engine::normalize::num;
    (media, format!("q {} 0 0 {} {} {} cm
", n(k), n(k), n(dx), n(dy)), "Q
".to_owned())
}

/// El PDF completo del índice: título (con «continuación» desde la segunda página) y una línea por documento con su
/// página de inicio alineada a la derecha. A4, Helvetica.
pub fn build_pdf(sheet: &IndexSheet) -> Vec<u8> {
    let pages = page_count(sheet.entries.len()) as usize;
    let (media_box, before, after) = page_frame(sheet.page);
    let page_id = |i: usize| 4 + i;
    let content_id = |i: usize| 4 + pages + i;
    let kids = (0..pages).map(|i| format!("{} 0 R", page_id(i))).collect::<Vec<_>>().join(" ");
    let mut objs: Vec<(usize, Vec<u8>)> = vec![
        (1, b"<< /Type /Catalog /Pages 2 0 R >>".to_vec()),
        (2, format!("<< /Type /Pages /Kids [{kids}] /Count {pages} >>").into_bytes()),
        (3, b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_vec()),
    ];
    for i in 0..pages {
        let body = format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox {media_box} /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>",
            content_id(i)
        );
        objs.push((page_id(i), body.into_bytes()));
    }
    for i in 0..pages {
        let mut stream = before.clone().into_bytes();
        let heading = Msg::new("engine.index.title").render(sheet.locale);
        let title = if i == 0 { heading } else { Msg::new("engine.index.continued").with("title", heading).render(sheet.locale) };
        text_at(&mut stream, 16, 56.0, 800.0, &fit(&title));
        text_at(&mut stream, 11, 56.0, 782.0, &fit(&sheet.title));
        // Encabezados de columna: «Documento» a la izquierda y «Página» alineado a la derecha como los números.
        let (doc_head, page_head) = (Msg::new("engine.index.document").render(sheet.locale), Msg::new("engine.index.page").render(sheet.locale));
        text_at(&mut stream, 9, 56.0, 760.0, &doc_head);
        text_at(&mut stream, 9, 539.0 - 5.0 * page_head.chars().count() as f64, 760.0, &page_head);
        for (k, (name, page)) in sheet.entries.iter().skip(i * LINES_PER_PAGE).take(LINES_PER_PAGE).enumerate() {
            let y = 742.0 - 17.0 * k as f64;
            text_at(&mut stream, 11, 56.0, y, &fit(name));
            let digits = page.to_string();
            text_at(&mut stream, 11, 539.0 - 6.2 * digits.len() as f64, y, &digits);
        }
        stream.extend_from_slice(after.as_bytes());
        let mut body = format!("<< /Length {} >>\nstream\n", stream.len()).into_bytes();
        body.extend_from_slice(&stream);
        body.extend_from_slice(b"endstream");
        objs.push((content_id(i), body));
    }
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (id, body) in &objs {
        offsets.push(out.len());
        out.extend_from_slice(format!("{id} 0 obj\n").as_bytes());
        out.extend_from_slice(body);
        out.extend_from_slice(b"\nendobj\n");
    }
    let size = objs.len() + 1;
    let xref = out.len();
    out.extend_from_slice(format!("xref\n0 {size}\n0000000000 65535 f \n").as_bytes());
    for o in offsets {
        out.extend_from_slice(format!("{o:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(format!("trailer\n<< /Size {size} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n").as_bytes());
    out
}

#[cfg(test)]
#[path = "indexsheet_tests.rs"]
mod tests;
