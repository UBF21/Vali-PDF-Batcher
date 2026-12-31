# Avisos de terceros

Vali-PDF-Batcher es MIT (ver `LICENSE`). El instalador incluye componentes de terceros con sus propias licencias, copiadas en `src-tauri/resources/licenses/`.

## PDFium

Lee y dibuja los PDFs (miniaturas, páginas, protección). Se usan los binarios de [pdfium-binaries](https://github.com/bblanchon/pdfium-binaries) (MIT, sin V8 ni XFA) y PDFium (Apache-2.0, con FreeType, ICU y otras bibliotecas que traen sus licencias en `licenses/pdfium/`).

## qpdf

Une los PDFs. [qpdf](https://github.com/qpdf/qpdf) 12.4.3, Apache-2.0 (también disponible bajo la Artistic License 2.0). Su aviso completo está en `qpdf-NOTICE.md`.

## Runtime de Visual C++

`msvcp140*.dll`, `vcruntime140*.dll` y `concrt140.dll` acompañan a qpdf y son redistribuibles según los términos de Microsoft para el Visual C++ Redistributable.

## Otros componentes

Las dependencias de Rust (`Cargo.lock`) y de JavaScript (`pnpm-lock.yaml`) conservan sus licencias; entre ellas: Tauri (MIT/Apache-2.0), React (MIT), Radix UI (MIT), Tailwind CSS (MIT), shadcn/ui (MIT), lucide (ISC), TanStack Virtual (MIT) y NumberFlow (MIT). La tipografía Inter se distribuye con licencia SIL OFL.

## Documentos de prueba

Los PDFs de los tests se generan en las pruebas; el repositorio no incluye documentos de terceros.
