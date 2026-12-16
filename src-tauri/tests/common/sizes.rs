//! Generador de PDFs sintéticos con tamaños de página variados (normalizar el tamaño, spec F): cada página dibuja un marco grueso pegado a
//! los bordes de su caja visible (así el rectángulo de tinta de la página renderizada ES la caja visible transformada) y un texto, y
//! puede llevar giro, `CropBox`, `UserUnit`, enlaces URI, un enlace interno con destino `/XYZ`, un campo de formulario con `/AP`,
//! la lista `/Annots` por referencia indirecta, ningún `/Contents` y relleno de texto para que la página pese como una real.
#![allow(dead_code)]

#[derive(Clone, Debug)]
pub struct PageSpec {
    pub w: f64,
    pub h: f64,
    pub rotate: i32,
    pub crop: Option<[f64; 4]>,
    pub user_unit: Option<f64>,
    pub link: bool,
    /// Enlace interno a la página `n` (desde 0) del mismo documento con destino `/XYZ`.
    pub goto: Option<usize>,
    pub widget: bool,
    pub no_contents: bool,
    pub indirect_annots: bool,
    /// Bytes aproximados de texto de relleno.
    pub filler: usize,
}

impl PageSpec {
    pub fn new(w: f64, h: f64) -> Self {
        Self { w, h, rotate: 0, crop: None, user_unit: None, link: false, goto: None, widget: false, no_contents: false, indirect_annots: false, filler: 0 }
    }
    pub fn a4() -> Self {
        Self::new(595.0, 842.0)
    }
    pub fn letter() -> Self {
        Self::new(612.0, 792.0)
    }
    pub fn rotated(mut self, r: i32) -> Self {
        self.rotate = r;
        self
    }
    pub fn cropped(mut self, c: [f64; 4]) -> Self {
        self.crop = Some(c);
        self
    }
    pub fn unit(mut self, u: f64) -> Self {
        self.user_unit = Some(u);
        self
    }
    pub fn with_link(mut self) -> Self {
        self.link = true;
        self
    }
    pub fn with_goto(mut self, to: usize) -> Self {
        self.goto = Some(to);
        self
    }
    pub fn with_widget(mut self) -> Self {
        self.widget = true;
        self
    }
    pub fn empty(mut self) -> Self {
        self.no_contents = true;
        self
    }
    pub fn indirect(mut self) -> Self {
        self.indirect_annots = true;
        self
    }
    pub fn filled(mut self, bytes: usize) -> Self {
        self.filler = bytes;
        self
    }

    /// Caja visible en el espacio de usuario: `[x0 y0 x1 y1]`.
    pub fn visible(&self) -> [f64; 4] {
        self.crop.unwrap_or([0.0, 0.0, self.w, self.h])
    }
}

#[derive(Clone, Debug)]
pub struct DocSpec {
    pub label: String,
    pub pages: Vec<PageSpec>,
    /// Un marcador por página con destino `/XYZ` (`x0+30`, `y1-30`).
    pub outline: bool,
    /// El `MediaBox` de la primera página va solo en el nodo `/Pages` (heredado), y las páginas no lo repiten.
    pub inherit_media: bool,
}

impl DocSpec {
    pub fn new(label: &str, pages: Vec<PageSpec>) -> Self {
        Self { label: label.into(), pages, outline: false, inherit_media: false }
    }
    pub fn with_outline(mut self) -> Self {
        self.outline = true;
        self
    }
    pub fn inheriting(mut self) -> Self {
        self.inherit_media = true;
        self
    }
}

fn n(v: f64) -> String {
    let s = format!("{v:.4}");
    s.trim_end_matches('0').trim_end_matches('.').to_owned()
}

fn rect(r: [f64; 4]) -> String {
    format!("[{} {} {} {}]", n(r[0]), n(r[1]), n(r[2]), n(r[3]))
}

fn content(label: &str, i: usize, p: &PageSpec) -> String {
    let [x0, y0, x1, y1] = p.visible();
    let (w, h) = (x1 - x0, y1 - y0);
    let mut s = format!("q 4 w {} {} {} {} re S Q\nBT /F1 24 Tf {} {} Td ({label} p{}) Tj ET\n", n(x0 + 2.0), n(y0 + 2.0), n(w - 4.0), n(h - 4.0), n(x0 + 30.0), n(y0 + h / 2.0), i + 1);
    let mut line = 0usize;
    while s.len() < p.filler {
        s.push_str(&format!("BT /F1 8 Tf {} {} Td (Lorem ipsum dolor sit amet {line} consectetur adipiscing elit) Tj ET\n", n(x0 + 30.0), n(y0 + 40.0 + (line % 40) as f64 * 9.0)));
        line += 1;
    }
    s
}

/// El PDF completo (xref y desplazamientos correctos).
pub fn build(doc: &DocSpec) -> Vec<u8> {
    let count = doc.pages.len();
    let page_id = |i: usize| 4 + i;
    let content_id = |i: usize| 4 + count + i;
    let mut next = 4 + 2 * count;
    let mut objs: Vec<(usize, Vec<u8>)> = Vec::new();
    let mut fields = Vec::new();
    let mut page_entries: Vec<String> = Vec::new();
    for (i, p) in doc.pages.iter().enumerate() {
        let [x0, y0, _x1, y1] = p.visible();
        let mut annots: Vec<String> = Vec::new();
        let add = |body: String, annots: &mut Vec<String>, next: &mut usize, objs: &mut Vec<(usize, Vec<u8>)>| {
            let id = *next;
            *next += 1;
            objs.push((id, body.into_bytes()));
            annots.push(format!("{id} 0 R"));
            id
        };
        if p.link {
            add(format!("<< /Type /Annot /Subtype /Link /Rect {} /Border [0 0 0] /A << /S /URI /URI (http://example.com/{i}) >> >>", rect([x0 + 20.0, y0 + 20.0, x0 + 120.0, y0 + 60.0])), &mut annots, &mut next, &mut objs);
        }
        if let Some(to) = p.goto {
            add(format!("<< /Type /Annot /Subtype /Link /Rect {} /Border [0 0 0] /Dest [{} 0 R /XYZ {} {} null] >>", rect([x0 + 20.0, y0 + 130.0, x0 + 80.0, y0 + 160.0]), page_id(to), n(x0 + 50.0), n(y1 - 50.0)), &mut annots, &mut next, &mut objs);
        }
        if p.widget {
            let (aw, ah) = (140.0, 30.0);
            let ap = next;
            next += 1;
            let body = format!("0 0 {aw} {ah} re S");
            objs.push((ap, format!("<< /Type /XObject /Subtype /Form /BBox [0 0 {aw} {ah}] /Length {} >>\nstream\n{body}\nendstream", body.len()).into_bytes()));
            let id = add(format!("<< /Type /Annot /Subtype /Widget /FT /Tx /T (campo{i}) /V (valor{i}) /F 4 /Rect {} /AP << /N {ap} 0 R >> >>", rect([x0 + 20.0, y0 + 80.0, x0 + 160.0, y0 + 110.0])), &mut annots, &mut next, &mut objs);
            fields.push(format!("{id} 0 R"));
        }
        let mut entry = String::from("<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >>");
        if !doc.inherit_media {
            entry.push_str(&format!(" /MediaBox {}", rect([0.0, 0.0, p.w, p.h])));
        }
        if p.rotate != 0 {
            entry.push_str(&format!(" /Rotate {}", p.rotate));
        }
        if let Some(c) = p.crop {
            entry.push_str(&format!(" /CropBox {}", rect(c)));
        }
        if let Some(u) = p.user_unit {
            entry.push_str(&format!(" /UserUnit {}", n(u)));
        }
        if !p.no_contents {
            entry.push_str(&format!(" /Contents {} 0 R", content_id(i)));
        }
        if !annots.is_empty() {
            if p.indirect_annots {
                let id = next;
                next += 1;
                objs.push((id, format!("[{}]", annots.join(" ")).into_bytes()));
                entry.push_str(&format!(" /Annots {id} 0 R"));
            } else {
                entry.push_str(&format!(" /Annots [{}]", annots.join(" ")));
            }
        }
        entry.push_str(" >>");
        page_entries.push(entry);
    }
    let mut catalog_extra = String::new();
    if !fields.is_empty() {
        catalog_extra.push_str(&format!(" /AcroForm << /Fields [{}] /DA (/F1 12 Tf 0 g) /DR << /Font << /F1 3 0 R >> >> >>", fields.join(" ")));
    }
    if doc.outline && count > 0 {
        let root = next;
        let first = next + 1;
        objs.push((root, format!("<< /Type /Outlines /First {first} 0 R /Last {} 0 R /Count {count} >>", first + count - 1).into_bytes()));
        for (i, p) in doc.pages.iter().enumerate() {
            let [x0, _, _, y1] = p.visible();
            let prev = if i > 0 { format!(" /Prev {} 0 R", first + i - 1) } else { String::new() };
            let nxt = if i + 1 < count { format!(" /Next {} 0 R", first + i + 1) } else { String::new() };
            objs.push((first + i, format!("<< /Title ({} marcador {}) /Parent {root} 0 R /Dest [{} 0 R /XYZ {} {} null]{prev}{nxt} >>", doc.label, i + 1, page_id(i), n(x0 + 30.0), n(y1 - 30.0)).into_bytes()));
        }
        catalog_extra.push_str(&format!(" /Outlines {root} 0 R"));
        next += count + 1;
    }
    let media = doc.pages.first().map_or(String::new(), |p| if doc.inherit_media { format!(" /MediaBox {}", rect([0.0, 0.0, p.w, p.h])) } else { String::new() });
    let kids = (0..count).map(|i| format!("{} 0 R", page_id(i))).collect::<Vec<_>>().join(" ");
    let mut all: Vec<(usize, Vec<u8>)> = vec![
        (1, format!("<< /Type /Catalog /Pages 2 0 R{catalog_extra} >>").into_bytes()),
        (2, format!("<< /Type /Pages /Kids [{kids}] /Count {count}{media} >>").into_bytes()),
        (3, b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_vec()),
    ];
    for (i, entry) in page_entries.into_iter().enumerate() {
        all.push((page_id(i), entry.into_bytes()));
        let text = content(&doc.label, i, &doc.pages[i]);
        all.push((content_id(i), format!("<< /Length {} >>\nstream\n{text}\nendstream", text.len()).into_bytes()));
    }
    all.extend(objs);
    all.sort_by_key(|(id, _)| *id);
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut offsets: Vec<Option<usize>> = vec![None; next];
    for (id, body) in &all {
        offsets[*id] = Some(out.len());
        out.extend_from_slice(format!("{id} 0 obj\n").as_bytes());
        out.extend_from_slice(body);
        out.extend_from_slice(b"\nendobj\n");
    }
    let xref = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", next).as_bytes());
    for o in offsets.iter().skip(1) {
        let line = o.map_or_else(|| "0000000000 65535 f \n".to_owned(), |o| format!("{o:010} 00000 n \n"));
        out.extend_from_slice(line.as_bytes());
    }
    out.extend_from_slice(format!("trailer\n<< /Size {next} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n").as_bytes());
    out
}

/// Escribe el documento y devuelve su ruta.
pub fn write(dir: &std::path::Path, name: &str, doc: &DocSpec) -> std::path::PathBuf {
    let p = dir.join(name);
    std::fs::write(&p, build(doc)).expect("escribir el PDF de prueba");
    p
}
