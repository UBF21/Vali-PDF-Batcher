//! Proveedor de archivos en la nube de pruebas para los e2e de interfaz: `cloud_provider <carpeta> <pdf-origen> <nombre>...`.
//! Registra la carpeta como raíz de sincronización (API de archivos en la nube de Windows, la de OneDrive) y crea un marcador de posición
//! sin hidratar por cada nombre, con el contenido del PDF de origen (que solo se lee). Imprime `READY` y atiende las descargas hasta
//! que se cierre su entrada estándar; entonces anula el registro. Mientras vive, leer un marcador lo descarga de verdad.
#![cfg(windows)]
#[path = "../tests/common/cloud_provider.rs"]
mod cloud_provider;

use std::io::{Read, Write};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 3 {
        eprintln!("uso: cloud_provider <carpeta> <pdf-origen> <nombre>...");
        std::process::exit(2);
    }
    let content: &'static Vec<u8> = Box::leak(Box::new(std::fs::read(&args[1]).expect("leer el PDF de origen")));
    let names: Vec<&str> = args[2..].iter().map(String::as_str).collect();
    let _root = cloud_provider::provider(std::path::Path::new(&args[0]), &names, content);
    println!("READY");
    std::io::stdout().flush().ok();
    let mut sink = Vec::new();
    std::io::stdin().read_to_end(&mut sink).ok();
}
