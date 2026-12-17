//! Cifrado de la salida (spec D): reglas de validación de la clave nueva, el trabajo de `qpdf` que la lleva y el rechazo con carpeta
//! vigilada. Sin E/S: el motor (`engine::qpdf`) escribe el trabajo en un archivo temporal privado y lo borra siempre.
//!
//! La clave nueva NUNCA se persiste ni se imprime: vive en `Secret` (con `zeroize`), el `Debug` de `EncryptSpec` la redacta y el
//! trabajo se serializa directamente a un búfer que se borra de memoria al escribirlo.
use crate::engine::EncryptSpec;
use crate::i18n::Msg;
use serde::Serialize;
use zeroize::Zeroize;

/// Largo máximo de una clave AES-256 (R6): 127 bytes UTF-8.
pub const MAX_PASSWORD_BYTES: usize = 127;

/// Una clave sirve si tiene entre 1 y 127 bytes y ningún carácter de control (un salto de línea o un NUL rompería el archivo de trabajo).
fn check_password(p: &str) -> Result<(), Msg> {
    if p.is_empty() {
        return Err(Msg::new("engine.encrypt.empty"));
    }
    if p.len() > MAX_PASSWORD_BYTES {
        return Err(Msg::new("engine.encrypt.tooLong").with("max", MAX_PASSWORD_BYTES));
    }
    if p.chars().any(char::is_control) {
        return Err(Msg::new("engine.encrypt.badChar"));
    }
    Ok(())
}

/// Valida el cifrado pedido: al menos una clave y cada una dentro de las reglas. Nunca cita la clave en el error.
pub fn validate(spec: &EncryptSpec) -> Result<(), Msg> {
    if spec.user.is_none() && spec.owner.is_none() {
        return Err(Msg::new("engine.encrypt.needOne"));
    }
    for p in [spec.user.as_ref(), spec.owner.as_ref()].into_iter().flatten() {
        check_password(p.expose())?;
    }
    Ok(())
}

/// Con la carpeta vigilada no hay nadie que escriba la clave (spec D, decisión D4): el perfil con «cifrar los lotes» no se puede vigilar.
/// Es el punto único de ese rechazo: lo llama la validación de la vigilancia (`watch::validate`).
pub fn reject_for_watch(encrypt_output: bool) -> Result<(), Msg> {
    if encrypt_output {
        Err(Msg::new("engine.encrypt.watchRejected"))
    } else {
        Ok(())
    }
}

/// Clave de permisos efectiva: la propia o, si falta, la de apertura. Con solo clave de permisos la de apertura queda vacía (abre sin clave).
fn effective(spec: &EncryptSpec) -> (&str, &str) {
    let user = spec.user.as_ref().map_or("", |s| s.expose());
    let owner = spec.owner.as_ref().map_or(user, |s| s.expose());
    (user, owner)
}

#[derive(Serialize)]
struct Job<'a> {
    encrypt: Enc<'a>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Enc<'a> {
    user_password: &'a str,
    owner_password: &'a str,
    #[serde(rename = "256bit")]
    bits: Perms,
}

#[derive(Serialize)]
struct Perms {
    print: &'static str,
    extract: &'static str,
    #[serde(rename = "modifyOther")]
    modify_other: &'static str,
    annotate: &'static str,
    form: &'static str,
    assemble: &'static str,
}

const fn yn(b: bool) -> &'static str {
    if b {
        "y"
    } else {
        "n"
    }
}

/// Trabajo de qpdf (`--job-json-file`) con el cifrado AES-256 (R6) y los permisos. Se usa un trabajo JSON y no argumentos posicionales
/// porque `--encrypt` toma las claves como argumentos sueltos: una clave que empiece por «-» la leería como opción. En el JSON cabe
/// cualquier carácter. El resultado lleva las claves: quien lo recibe lo escribe en el archivo temporal privado y lo borra de memoria.
pub fn job_json(spec: &EncryptSpec) -> Vec<u8> {
    let (user, owner) = effective(spec);
    // Cada casilla es un bit propio del PDF. No se usa `modify` de qpdf (un atajo que, con «none», cierra también anotar y formularios
    // aunque se hayan pedido): «Modificar» es `modifyOther` y «Anotar y rellenar formularios» abre `annotate` y `form` a la vez.
    let bits = Perms {
        print: if spec.print { "full" } else { "none" },
        extract: yn(spec.copy),
        modify_other: yn(spec.modify),
        annotate: yn(spec.annotate),
        form: yn(spec.annotate),
        assemble: yn(spec.assemble),
    };
    let job = Job { encrypt: Enc { user_password: user, owner_password: owner, bits } };
    // Serializar un struct con cadenas no falla.
    serde_json::to_vec(&job).unwrap_or_default()
}

/// Borra de memoria un búfer con claves.
pub fn wipe(buf: &mut Vec<u8>) {
    buf.zeroize();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(user: Option<&str>, owner: Option<&str>) -> EncryptSpec {
        let json = |v: Option<&str>| v.map_or("null".to_owned(), |v| serde_json::to_string(v).unwrap());
        let (u, o) = (json(user), json(owner));
        serde_json::from_str(&format!(r#"{{"user":{u},"owner":{o},"print":true,"copy":true,"modify":false,"annotate":true,"assemble":false}}"#)).unwrap()
    }

    fn json_of(s: &EncryptSpec) -> serde_json::Value {
        serde_json::from_slice(&job_json(s)).unwrap()
    }

    #[test]
    fn at_least_one_key_is_required() {
        assert_eq!(validate(&spec(None, None)).unwrap_err().code, "engine.encrypt.needOne");
        assert!(validate(&spec(Some("clave-e2e"), None)).is_ok());
        assert!(validate(&spec(None, Some("clave-e2e"))).is_ok());
    }

    #[test]
    fn an_empty_key_is_rejected_not_treated_as_missing() {
        assert_eq!(validate(&spec(Some(""), None)).unwrap_err().code, "engine.encrypt.empty");
        assert_eq!(validate(&spec(Some("clave-e2e"), Some(""))).unwrap_err().code, "engine.encrypt.empty");
    }

    #[test]
    fn keys_longer_than_127_bytes_are_rejected_counting_utf8_bytes() {
        assert!(validate(&spec(Some(&"a".repeat(127)), None)).is_ok());
        assert_eq!(validate(&spec(Some(&"a".repeat(128)), None)).unwrap_err().code, "engine.encrypt.tooLong");
        // 64 «ñ» son 128 bytes: pasan de 127 aunque sean 64 caracteres.
        assert_eq!(validate(&spec(Some(&"ñ".repeat(64)), None)).unwrap_err().code, "engine.encrypt.tooLong");
        assert!(validate(&spec(Some(&"ñ".repeat(63)), None)).is_ok());
    }

    #[test]
    fn control_characters_are_rejected() {
        for bad in ["a\nb", "a\rb", "a\0b", "a\tb"] {
            assert_eq!(validate(&spec(Some(bad), None)).unwrap_err().code, "engine.encrypt.badChar", "{bad:?}");
        }
    }

    #[test]
    fn the_validation_error_never_quotes_the_key() {
        let e = validate(&spec(Some(&format!("clave-e2e{}", "x".repeat(130))), None)).unwrap_err();
        assert!(!format!("{e:?}").contains("clave-e2e"));
    }

    #[test]
    fn a_profile_with_encryption_cannot_be_watched() {
        assert_eq!(reject_for_watch(true).unwrap_err().code, "engine.encrypt.watchRejected");
        assert!(reject_for_watch(false).is_ok());
    }

    #[test]
    fn only_an_open_key_uses_it_for_permissions_too() {
        let j = json_of(&spec(Some("clave-e2e"), None));
        assert_eq!(j["encrypt"]["userPassword"], "clave-e2e");
        assert_eq!(j["encrypt"]["ownerPassword"], "clave-e2e", "con clave de apertura y sin la de permisos, qpdf rechazaría la de permisos vacía por insegura");
    }

    #[test]
    fn only_a_permissions_key_opens_without_a_key() {
        let j = json_of(&spec(None, Some("clave-e2e")));
        assert_eq!(j["encrypt"]["userPassword"], "");
        assert_eq!(j["encrypt"]["ownerPassword"], "clave-e2e");
    }

    #[test]
    fn two_keys_are_kept_apart() {
        let j = json_of(&spec(Some("abre-e2e"), Some("permisos-e2e")));
        assert_eq!((j["encrypt"]["userPassword"].as_str(), j["encrypt"]["ownerPassword"].as_str()), (Some("abre-e2e"), Some("permisos-e2e")));
    }

    #[test]
    fn the_job_is_aes_256_and_maps_every_permission_exactly() {
        let j = json_of(&spec(Some("clave-e2e"), None));
        let b = &j["encrypt"]["256bit"];
        assert_eq!(b["print"], "full");
        assert_eq!(b["extract"], "y");
        assert_eq!(b["modifyOther"], "n");
        // Anotar y rellenar formularios sigue permitido aunque «Modificar» esté cerrado (son bits distintos del PDF).
        assert_eq!((b["annotate"].as_str(), b["form"].as_str(), b["assemble"].as_str()), (Some("y"), Some("y"), Some("n")));
        assert!(b.get("modify").is_none());
        assert!(j["encrypt"].get("128bit").is_none() && j["encrypt"].get("40bit").is_none(), "solo AES-256: nada de RC4 ni AES-128");
    }

    #[test]
    fn permissions_follow_the_boxes_when_modifying_is_allowed() {
        let s: EncryptSpec = serde_json::from_str(r#"{"user":"clave-e2e","print":false,"copy":false,"modify":true,"annotate":true,"assemble":true}"#).unwrap();
        let b = &json_of(&s)["encrypt"]["256bit"];
        assert_eq!((b["print"].as_str(), b["extract"].as_str(), b["modifyOther"].as_str()), (Some("none"), Some("n"), Some("y")));
        assert_eq!((b["annotate"].as_str(), b["form"].as_str(), b["assemble"].as_str()), (Some("y"), Some("y"), Some("y")));
        let none: EncryptSpec = serde_json::from_str(r#"{"user":"clave-e2e","modify":true,"annotate":false,"assemble":false}"#).unwrap();
        let b = &json_of(&none)["encrypt"]["256bit"];
        assert_eq!((b["annotate"].as_str(), b["form"].as_str(), b["assemble"].as_str()), (Some("n"), Some("n"), Some("n")));
    }

    #[test]
    fn any_character_survives_the_json_even_a_leading_dash_quotes_and_accents() {
        for key in ["-abc", "contraseña-ñ", "con \"comillas\" y \\barra", " con espacios "] {
            let j = json_of(&spec(Some(key), None));
            assert_eq!(j["encrypt"]["userPassword"], key);
        }
    }

    #[test]
    fn wipe_clears_the_buffer() {
        let mut b = job_json(&spec(Some("clave-e2e"), None));
        assert!(String::from_utf8_lossy(&b).contains("clave-e2e"));
        wipe(&mut b);
        assert!(b.is_empty());
    }
}
