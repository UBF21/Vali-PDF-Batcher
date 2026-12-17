//! PDFs sintéticos con lo que la unión no conserva (spec §17 R2): firma digital, formulario XFA y capas (contenido opcional). Sin
//! criptografía real: la firma es un campo `/FT /Sig` con un `/V` de tipo `/Sig` con `/ByteRange` y `/Contents`, que es lo que mira la
//! detección (y lo que un lector usa para decir «firmado»). Variantes: con flujos de objetos y cifradas, rehechas con qpdf.
#![allow(dead_code)]
use super::rawpdf::Raw;
use super::{encrypt, run_qpdf, Enc};
use std::path::{Path, PathBuf};

/// Página carta con un texto y las anotaciones que se pidan.
fn page(r: &mut Raw, annots: &str, text: &str) {
    r.obj(2, "<< /Type /Pages /Kids [10 0 R] /Count 1 >>").obj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    r.obj(10, &format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 50 0 R{annots} >>"));
    r.stream(50, "", format!("BT /F1 24 Tf 50 700 Td ({text}) Tj ET\n").as_bytes());
}

/// Firmado: `/AcroForm /SigFlags 3` y un campo de firma con valor (`/V` → diccionario `/Sig` con `/ByteRange` y `/Contents`).
pub fn signed(dir: &Path, name: &str) -> PathBuf {
    let mut r = Raw::new();
    r.obj(1, "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [90 0 R] /SigFlags 3 >> >>");
    page(&mut r, " /Annots [90 0 R]", "Contrato firmado");
    r.obj(90, "<< /Type /Annot /Subtype /Widget /FT /Sig /T (Firma1) /V 91 0 R /F 132 /Rect [0 0 0 0] /P 10 0 R >>");
    let contents = "0".repeat(256);
    r.obj(91, &format!("<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /ByteRange [0 100 400 200] /Contents <3082{contents}> /M (D:20261217120000Z) /Name (Prueba) >>"));
    r.write(dir, name, 1)
}

/// Campo de firma SIN firmar (sin `/V`): un formulario que espera una firma no es un documento firmado.
pub fn unsigned_field(dir: &Path, name: &str) -> PathBuf {
    let mut r = Raw::new();
    r.obj(1, "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [90 0 R] >> >>");
    page(&mut r, " /Annots [90 0 R]", "Para firmar");
    r.obj(90, "<< /Type /Annot /Subtype /Widget /FT /Sig /T (Firma1) /F 4 /Rect [50 100 250 150] /P 10 0 R >>");
    r.write(dir, name, 1)
}

/// Formulario XFA (4 paquetes XML mínimos) con un campo AcroForm de respaldo con valor.
pub fn xfa(dir: &Path, name: &str) -> PathBuf {
    let mut r = Raw::new();
    r.obj(1, "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [90 0 R] /DA (/F1 12 Tf 0 g) /DR << /Font << /F1 3 0 R >> >> /XFA [(preamble) 80 0 R (template) 81 0 R (datasets) 82 0 R (postamble) 83 0 R] >> >>");
    page(&mut r, " /Annots [90 0 R]", "Formulario XFA de respaldo");
    r.stream(80, "", b"<xdp:xdp xmlns:xdp=\"http://ns.adobe.com/xdp/\">");
    r.stream(81, "", b"<template xmlns=\"http://www.xfa.org/schema/xfa-template/3.3/\"><subform name=\"f\"><field name=\"campo\"/></subform></template>");
    r.stream(82, "", b"<xfa:datasets xmlns:xfa=\"http://www.xfa.org/schema/xfa-data/1.0/\"><xfa:data><f><campo>valor</campo></f></xfa:data></xfa:datasets>");
    r.stream(83, "", b"</xdp:xdp>");
    r.stream(84, "/Type /XObject /Subtype /Form /BBox [0 0 140 30]", b"0 0 140 30 re S");
    r.obj(90, "<< /Type /Annot /Subtype /Widget /FT /Tx /T (campo) /V (valor) /F 4 /Rect [50 600 190 630] /AP << /N 84 0 R >> /P 10 0 R >>");
    r.write(dir, name, 1)
}

/// Dos capas: roja visible y azul OCULTA por defecto (`/D /OFF`), más una marca negra sin capa.
pub fn layers(dir: &Path, name: &str) -> PathBuf {
    let mut r = Raw::new();
    r.obj(1, "<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [20 0 R 21 0 R] /D << /Order [20 0 R 21 0 R] /OFF [21 0 R] /ON [20 0 R] >> >> >>");
    r.obj(2, "<< /Type /Pages /Kids [10 0 R] /Count 1 >>");
    r.obj(20, "<< /Type /OCG /Name (Visible) >>").obj(21, "<< /Type /OCG /Name (Oculta) >>");
    r.obj(10, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Properties << /L1 20 0 R /L2 21 0 R >> >> /Contents 50 0 R >>");
    r.stream(50, "", b"/OC /L1 BDC 1 0 0 rg 50 500 100 100 re f EMC /OC /L2 BDC 0 0 1 rg 300 500 100 100 re f EMC 0 g 50 100 100 100 re f\n");
    r.write(dir, name, 1)
}

/// Un PDF corriente de una página (el caso negativo).
pub fn plain(dir: &Path, name: &str) -> PathBuf {
    let mut r = Raw::new();
    r.obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
    page(&mut r, "", "Factura normal");
    r.write(dir, name, 1)
}

/// El mismo PDF reescrito por qpdf con flujos de objetos comprimidos (el catálogo deja de estar a la vista en los bytes).
pub fn with_object_streams(qpdf: &Path, src: &Path) -> PathBuf {
    let dst = src.with_extension("objstm.pdf");
    let (code, text) = run_qpdf(qpdf, &["--object-streams=generate", "--compress-streams=y", &src.to_string_lossy(), &dst.to_string_lossy()]);
    assert!(code == 0 || code == 3, "qpdf --object-streams: {text}");
    dst
}

/// Cifrado AES-256 con contraseña de apertura (conserva los flujos de objetos si los había).
pub fn encrypted(qpdf: &Path, src: &Path, password: &str) -> PathBuf {
    let dst = src.with_extension("cifrado.pdf");
    encrypt(qpdf, src, &dst, password, "propietario-e2e", Enc::Aes256);
    dst
}

/// Firmado, pero con el campo de firma ANIDADO: `/AcroForm /Fields` apunta a un campo padre y la firma es su hijo (`/Kids`).
pub fn signed_nested(dir: &Path, name: &str) -> PathBuf {
    let mut r = Raw::new();
    r.obj(1, "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [89 0 R] /SigFlags 3 >> >>");
    page(&mut r, " /Annots [90 0 R]", "Firma anidada");
    r.obj(89, "<< /T (Firmas) /Kids [90 0 R] >>");
    r.obj(90, "<< /Type /Annot /Subtype /Widget /Parent 89 0 R /FT /Sig /T (Firma1) /V 91 0 R /F 132 /Rect [0 0 0 0] /P 10 0 R >>");
    r.obj(91, &format!("<< /Type /Sig /Filter /Adobe.PPKLite /ByteRange [0 100 400 200] /Contents <3082{}> >>", "0".repeat(64)));
    r.write(dir, name, 1)
}
