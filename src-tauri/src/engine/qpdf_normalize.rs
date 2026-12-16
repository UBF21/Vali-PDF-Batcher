//! Normalización del tamaño de página con qpdf (spec F, ruta A del spike N0): lee los objetos con `--json=2`, deja que
//! `normalize_update` calcule los cambios y los aplica con `--update-from-json`, comprobando el resultado releído antes de
//! sustituir el archivo. Mismo plazo, cancelación y limpieza que el cifrado (`exec`): un fallo deja `pdf` como estaba y sin restos.
//! El JSON temporal (junto al `.part`, como el de los marcadores) no lleva claves: el `.part` ya está sin cifrar.
use super::*;
use crate::engine::{normalize, normalize_update, NormalizeSpec};

/// Los objetos del PDF tal como los vuelca qpdf, el orden de las páginas y el mayor número de objeto.
struct Dump {
    objects: serde_json::Map<String, Value>,
    pages: Vec<String>,
    max_id: u32,
}

impl QpdfMerger {
    /// `qpdf --json=2` con plazo y cancelación (como `exec`).
    fn json_cancellable(&self, pdf: &Path, args: &[&str], cancel: &AtomicBool) -> Result<Value, EngineError> {
        let mut cmd = self.command();
        cmd.arg("--json=2").args(args).arg(pdf);
        let run = self.exec(&mut cmd, cancel, &[])?;
        match run.code {
            0 | 3 => serde_json::from_str(&run.stdout).map_err(|e| EngineError::Corrupt(Detail::new("jsonBad_pages").with("detail", e))),
            _ => Err(classify::qpdf_error(&run.stderr).unwrap_or_else(|| EngineError::Corrupt(Detail::new("jsonFail_pages").with("detail", run.stderr.trim())))),
        }
    }

    fn dump_pages(&self, pdf: &Path, cancel: &AtomicBool) -> Result<Dump, EngineError> {
        let mut info = self.json_cancellable(pdf, &["--json-key=pages", "--json-key=qpdf"], cancel)?;
        let pages: Vec<String> = info["pages"]
            .as_array()
            .ok_or_else(|| EngineError::Corrupt(Detail::new("qpdfNoPages")))?
            .iter()
            .filter_map(|p| p["object"].as_str().map(str::to_owned))
            .collect();
        let max_id = info["qpdf"][0]["maxobjectid"].as_u64().and_then(|v| u32::try_from(v).ok()).ok_or_else(|| EngineError::Corrupt(Detail::new("qpdfNoMaxObj")))?;
        match info["qpdf"][1].take() {
            Value::Object(objects) => Ok(Dump { objects, pages, max_id }),
            _ => Err(EngineError::Corrupt(Detail::new("qpdfNoPages"))),
        }
    }

    /// Aplica `update` a `pdf` escribiendo `<pdf>.<tag>`; solo si qpdf termina bien y `verify` lo da por bueno lo renombra sobre el original.
    fn apply_update(&self, pdf: &Path, update: &Value, tag: &str, cancel: &AtomicBool, verify: &dyn Fn(&Path) -> Result<(), EngineError>) -> Result<(), EngineError> {
        let stem = pdf.as_os_str().to_string_lossy().into_owned();
        let (json_path, marked) = (PathBuf::from(format!("{stem}.{tag}.json")), PathBuf::from(format!("{stem}.{tag}")));
        let run = || -> Result<(), EngineError> {
            let bytes = serde_json::to_vec(update).map_err(|e| EngineError::Io(e.to_string().into()))?;
            fs::write(&json_path, bytes).map_err(|e| classify::io_error("prepareChanges", &e))?;
            let mut cmd = self.command();
            cmd.arg(pdf).arg(format!("--update-from-json={}", json_path.display())).arg(&marked);
            let out = self.exec(&mut cmd, cancel, &[])?;
            if !matches!(out.code, 0 | 3) {
                return Err(classify::qpdf_error(&out.stderr).unwrap_or_else(|| EngineError::Corrupt(Detail::new("qpdfWriteChanges").with("detail", out.stderr.trim()))));
            }
            verify(&marked)?;
            fs::rename(&marked, pdf).map_err(|e| classify::io_error("saveChanges", &e))
        };
        let result = run();
        let _ = fs::remove_file(&json_path);
        let _ = fs::remove_file(&marked);
        result
    }

    /// Normaliza `pdf` en su sitio y devuelve las páginas tratadas; 0 = todas cumplían y no se reescribió nada.
    pub(super) fn normalize_in_place(&self, pdf: &Path, spec: &NormalizeSpec, cancel: &AtomicBool) -> Result<u32, EngineError> {
        let target = normalize::resolve_target(spec.target, None).map_err(|e| EngineError::Corrupt(Detail::new(e.detail())))?;
        let before = self.dump_pages(pdf, cancel)?;
        let plan = normalize_update::build_update(&before.objects, &before.pages, before.max_id, target, spec)?;
        if plan.treated == 0 {
            return Ok(0);
        }
        let expected = before.pages.len();
        drop(before);
        self.apply_update(pdf, &plan.update, "tamano", cancel, &|marked| {
            let after = self.dump_pages(marked, cancel)?;
            normalize_update::check_output(&after.objects, &after.pages, expected, target, spec)
        })?;
        Ok(plan.treated)
    }
}
