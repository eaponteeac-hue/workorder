# Órdenes del Almacén

App de El Almacén Clandestino para el equipo: órdenes de trabajo, disponibilidad, reuniones y avisos.
Funciona por completo en Netlify; ya no depende de Claude ni de ninguna otra cuenta externa.

## Cómo entrar

El sitio está protegido con la contraseña del proyecto en Netlify. La primera vez, la app pide tu nombre;
se guarda en el teléfono y sirve para firmar lo que creas y para el filtro «Mías».

## Instalar en el teléfono

- **iPhone:** abre el sitio en Safari → Compartir → «Agregar a inicio».
- **Android:** abre el sitio en Chrome → menú ⋮ → «Instalar app».

## Archivos

- `index.html`, `app.css`, `app.js` — la app (pantallas y lógica).
- `manifest.webmanifest`, `sw.js`, `icons/` — lo necesario para instalarla como app.
- `../netlify/functions/api.ts` — la API (`/api/orders`, `/api/availability`, `/api/meetings`, `/api/notices`).
- `../db/schema.ts` — las tablas de la base de datos (Netlify Database).

La configuración de Netlify (`netlify.toml`) está en la raíz del repositorio y publica esta carpeta.
