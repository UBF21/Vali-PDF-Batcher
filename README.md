# Vali-PDF-Batcher

Aplicación de escritorio para Windows que une muchos PDFs en lotes con límite de páginas o de peso. Todo ocurre en tu equipo: los documentos no se envían a ningún servidor.

## Qué hace

- Une PDFs en lotes por **número de páginas** o por **peso (MB)**, respetando el orden de tu lista, con opción de **adelantar** documentos para rellenar mejor y de **partir documentos grandes**.
- Plan visible antes de ejecutar, orden manual, miniaturas, detección de duplicados y de PDFs protegidos o dañados.
- Perfiles de reglas (con cuatro de fábrica), historial, reporte de cada corrida y verificación del resultado.
- Ayuda integrada con un **laboratorio de ejemplos** animado que explica cómo se arman los lotes.
- Interfaz en español e inglés.

## Instalar

Descarga `Vali-PDF-Batcher_<versión>_x64-setup.exe` desde la página de [Releases](../../releases) y ejecútalo. Se instala solo para tu usuario, sin permisos de administrador.

> **Aviso de Windows.** Mientras el instalador no esté firmado con un certificado de firma de código, Windows SmartScreen puede mostrar «Windows protegió su PC». Pulsa «Más información» y «Ejecutar de todas formas». Algunos antivirus pueden marcar el instalador por ser desconocido; si te preocupa, compílalo tú desde el código (abajo).

## Compilar desde el código

Requisitos: Windows 10/11 x64, [Node.js](https://nodejs.org) 24 o superior, [pnpm](https://pnpm.io), [Rust](https://rustup.rs) estable y las herramientas de compilación de Visual Studio (C++).

```powershell
pnpm install
pnpm binaries          # descarga PDFium y qpdf (versión fija, con suma SHA-256)
pnpm tauri dev         # desarrollo
pnpm tauri build       # genera el instalador NSIS en src-tauri/target/release/bundle/nsis/
```

`pnpm binaries` deja `pdfium.dll` en `src-tauri/resources/` y qpdf con sus DLL en `src-tauri/binaries/`. Esas carpetas no se guardan en git.

## Pruebas

```powershell
pnpm test              # unitarias (Vitest)
pnpm i18n:check        # catálogos de idioma
cargo test --manifest-path src-tauri/Cargo.toml
pnpm e2e:ui            # e2e con la app real (Playwright por CDP; ver docs/)
```

Los e2e necesitan un corpus de PDFs reales (`E2E_CORPUS`) y tardan unos 40 minutos; no corren en la integración continua.

## Tecnología

Tauri 2 (Rust) · React + TypeScript · shadcn/ui · [PDFium](https://pdfium.googlesource.com/pdfium/) para leer y [qpdf](https://qpdf.sourceforge.io) para unir.

## Documentación

- [`docs/verificacion-manual-m1.md`](docs/verificacion-manual-m1.md): pasos de verificación manual.
- [`docs/contrato-cli.md`](docs/contrato-cli.md): argumentos de línea de comandos.
- [`docs/i18n-anadir-un-idioma.md`](docs/i18n-anadir-un-idioma.md): cómo añadir un idioma.
- [`docs/auditoria/auditoria-final-mvp.md`](docs/auditoria/auditoria-final-mvp.md): estado frente al diseño.

## Licencia

[MIT](LICENSE). PDFium, qpdf y el runtime de Visual C++ que viajan en el instalador conservan sus licencias, incluidas en `src-tauri/resources/licenses/`.
