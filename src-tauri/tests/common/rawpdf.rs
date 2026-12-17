//! Constructor mínimo de PDFs a mano para las pruebas de casos raros (capas, apariencias, XFA, destinos): el que llama escribe el cuerpo
//! de cada objeto y este módulo pone la cabecera, la tabla de referencias cruzadas y el trailer.
#![allow(dead_code)]
use std::path::{Path, PathBuf};

#[derive(Default)]
pub struct Raw {
    objs: Vec<(usize, Vec<u8>)>,
}

impl Raw {
    pub fn new() -> Self {
        Self::default()
    }

    /// Objeto con cuerpo textual (diccionario, arreglo, número…).
    pub fn obj(&mut self, id: usize, body: &str) -> &mut Self {
        self.objs.push((id, body.as_bytes().to_vec()));
        self
    }

    /// Flujo con los pares extra del diccionario (`/Type /XObject …`) y sus datos sin filtro.
    pub fn stream(&mut self, id: usize, dict: &str, data: &[u8]) -> &mut Self {
        let mut body = format!("<< {dict} /Length {} >>\nstream\n", data.len()).into_bytes();
        body.extend_from_slice(data);
        body.extend_from_slice(b"\nendstream");
        self.objs.push((id, body));
        self
    }

    pub fn build(&self, root: usize) -> Vec<u8> {
        let size = self.objs.iter().map(|(id, _)| id + 1).max().unwrap_or(1);
        let mut out = b"%PDF-1.7\n".to_vec();
        let mut offsets: Vec<Option<usize>> = vec![None; size];
        for (id, body) in &self.objs {
            offsets[*id] = Some(out.len());
            out.extend_from_slice(format!("{id} 0 obj\n").as_bytes());
            out.extend_from_slice(body);
            out.extend_from_slice(b"\nendobj\n");
        }
        let xref = out.len();
        out.extend_from_slice(format!("xref\n0 {size}\n0000000000 65535 f \n").as_bytes());
        for o in offsets.iter().skip(1) {
            let line = o.map_or_else(|| "0000000000 65535 f \n".to_owned(), |o| format!("{o:010} 00000 n \n"));
            out.extend_from_slice(line.as_bytes());
        }
        out.extend_from_slice(format!("trailer\n<< /Size {size} /Root {root} 0 R >>\nstartxref\n{xref}\n%%EOF\n").as_bytes());
        out
    }

    pub fn write(&self, dir: &Path, name: &str, root: usize) -> PathBuf {
        let p = dir.join(name);
        std::fs::write(&p, self.build(root)).expect("escribir el PDF de prueba");
        p
    }
}

/// Número en texto PDF sin ceros sobrantes.
pub fn n(v: f64) -> String {
    let s = format!("{v:.4}");
    s.trim_end_matches('0').trim_end_matches('.').to_owned()
}
