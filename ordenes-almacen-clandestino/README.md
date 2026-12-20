# Órdenes del Almacén

Ícono instalable (PWA) para abrir la app de órdenes de trabajo de El Almacén Clandestino desde la pantalla de inicio del teléfono.

La app en sí vive en Claude: https://claude.ai/artifact/8ftY1Uago1aHbAEB9hiLo1
Este sitio solo la abre. Las órdenes, reuniones y avisos siguen funcionando allí.

## Instalar en el teléfono

- **iPhone:** abre el sitio en Safari → Compartir → «Agregar a inicio».
- **Android:** abre el sitio en Chrome → menú ⋮ → «Instalar app».

La primera vez, inicia sesión en Claude con el correo al que te invitaron (cuenta gratis).

## Archivos

- `index.html` — pantalla de inicio y redirección a la app.
- `manifest.webmanifest` — nombre, colores e íconos de la app.
- `sw.js` — service worker mínimo para que se pueda instalar.
- `icons/` — íconos generados del logo.

La configuración de Netlify (`netlify.toml`) está en la raíz del repositorio y publica esta carpeta.
