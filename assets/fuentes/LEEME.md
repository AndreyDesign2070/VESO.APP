# Tipografias de la app (punto 38 del Word)

Los archivos `.woff2` de las tipografias viven en este archivo, `fuentes.json`, en base64.

## Por que asi

El repositorio se edita desde el editor web de GitHub, que solo acepta texto: no permite
subir archivos binarios. Guardar los woff2 en base64 dentro de este JSON deja los archivos
en el repo, versionados y en un solo lugar, sin meter nada a mano en el CSS.

## Como funciona

`vite.config.ts` lee `assets/fuentes/fuentes.json` al arrancar el build y escribe cada
fuente como archivo real en `public/fonts/` (con su nombre original). De ahi Vite las copia
a `dist/fonts/`, y `src/index.css` las declara con `@font-face` apuntando a `/fonts/...`.
La app las sirve desde su propio dominio: no hay enlaces a Google Fonts ni a ningun servicio
externo.

Fuentes incluidas:

- `poppins-400.woff2`, `poppins-600.woff2`, `poppins-700.woff2` (familia de marca "VESO Marca")
- `plusjakarta-400.woff2`, `plusjakarta-600.woff2` (texto general)
- `cormorant-italic-600.woff2` (cursivas de acento)

## Como cambiarlo cuando se puedan subir binarios

1. Pon los `.woff2` directamente en `public/fonts/` (con los mismos nombres).
2. Borra `assets/fuentes/fuentes.json` y el bloque "Punto 38" de `vite.config.ts`.
3. No hay que tocar `src/index.css`: sigue apuntando a `/fonts/...`.

Si algun dia se guarda un token de GitHub con permiso sobre el repo, se puede subir los
binarios por la API y aplicar el paso 1 y 2 de arriba.
