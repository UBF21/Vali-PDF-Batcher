# Política de seguridad

## Versiones con soporte

Solo se corrige la última versión publicada.

| Versión | Soporte |
| --- | --- |
| 0.1.x | Sí |

## Cómo reportar una vulnerabilidad

**No abras un issue público.** Usa el reporte privado de GitHub:
[Security → Report a vulnerability](../../security/advisories/new).

Incluye, si puedes: versión de la aplicación, formato del archivo involucrado, pasos para reproducirlo y el impacto
que observas (por ejemplo, escritura fuera de la carpeta de destino).

Se acusa recibo en unos días y se informa del avance hasta publicar la corrección. Cuando exista, la versión con el
arreglo se anuncia en el [CHANGELOG](CHANGELOG.md) y en las *releases*.

## Qué se considera en alcance

- Escritura de archivos fuera de la carpeta de destino elegida, o pisar un archivo existente sin que el usuario lo haya pedido («Sobrescribir» exige confirmación).
- Borrado o modificación no pedidos de los PDFs originales (la app nunca los cambia; solo los copia o mueve si se pide).
- Exposición de contraseñas de PDFs protegidos (no se guardan en disco ni salen en reportes, historial o registros).
- Que un PDF malicioso o dañado cuelgue, bloquee o cierre la app, o ejecute código (PDFium y qpdf procesan documentos no confiables).
- Cualquier salida de red: la aplicación debe funcionar sin conexión.

PDFium y qpdf se descargan de sus páginas oficiales con la versión y la suma SHA-256 fijadas en `scripts/fetch-binaries.mjs`. Las vulnerabilidades de las bibliotecas de terceros se vigilan en cada CI con `cargo audit` y `pnpm audit`.
