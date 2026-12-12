//! Archivos «solo en la nube» (OneDrive y similares, spec §13): el contenido no está en el disco y leerlo lo descargaría.

use std::path::Path;

/// `FILE_ATTRIBUTE_OFFLINE`: el contenido no está disponible de inmediato.
const ATTR_OFFLINE: u32 = 0x0000_1000;
/// `FILE_ATTRIBUTE_RECALL_ON_OPEN`: abrirlo descarga el contenido.
const ATTR_RECALL_ON_OPEN: u32 = 0x0004_0000;
/// `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS`: leerlo descarga el contenido (marcador de posición de OneDrive «solo en línea»).
const ATTR_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;

/// ¿Estos atributos de Windows indican un archivo cuyo contenido está solo en la nube?
pub fn attrs_are_cloud_only(attrs: u32) -> bool {
    attrs & (ATTR_OFFLINE | ATTR_RECALL_ON_OPEN | ATTR_RECALL_ON_DATA_ACCESS) != 0
}

/// ¿El archivo está solo en la nube? Mirar sus atributos no descarga nada. Fuera de Windows nunca.
pub fn is_cloud_only(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        std::fs::metadata(path).is_ok_and(|m| attrs_are_cloud_only(m.file_attributes()))
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        false
    }
}

/// Aviso para el usuario (mismo texto que `engine.cloud.hint`): qué hacer con un archivo solo en la nube.
pub const CLOUD_HINT: &str = "Está solo en la nube (OneDrive): descárgalo con «Mantener siempre en este dispositivo» y vuelve a añadirlo.";

/// El aviso como error de comando (la interfaz lo traduce por su código).
pub fn hint_ipc() -> String {
    crate::i18n::Msg::new("engine.cloud.hint").ipc()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_and_recall_attributes_mean_cloud_only() {
        assert!(attrs_are_cloud_only(ATTR_OFFLINE));
        assert!(attrs_are_cloud_only(ATTR_RECALL_ON_OPEN));
        assert!(attrs_are_cloud_only(ATTR_RECALL_ON_DATA_ACCESS));
        assert!(attrs_are_cloud_only(0x20 | ATTR_RECALL_ON_DATA_ACCESS), "mezclado con ARCHIVE");
    }

    #[test]
    fn ordinary_attributes_are_local() {
        assert!(!attrs_are_cloud_only(0x20)); // ARCHIVE
        assert!(!attrs_are_cloud_only(0x80)); // NORMAL
        assert!(!attrs_are_cloud_only(0x01 | 0x20)); // READONLY | ARCHIVE
        assert!(!attrs_are_cloud_only(0));
    }

    #[test]
    fn a_missing_file_is_not_cloud_only() {
        assert!(!is_cloud_only(Path::new("no/existe.pdf")));
    }

    #[cfg(windows)]
    #[test]
    fn a_real_local_file_is_not_cloud_only() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().join("a.pdf");
        std::fs::write(&p, b"%PDF-1.4").unwrap();
        assert!(!is_cloud_only(&p));
    }
}
