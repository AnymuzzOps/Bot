# Bot

Organizador personal en español con tareas, compras, inventario, movimientos, suscripciones, turnos, recuerdos e historial. La aplicación abre sin cuenta y guarda los datos en IndexedDB. No hay sincronización entre dispositivos. Las migraciones de Supabase se conservan como referencia histórica.

## Ejecutar en local

Usa Node 22.12 o posterior y npm desde la raíz.

```sh
npm ci
npm run dev:frontend
```

Sin `VITE_API_URL` la aplicación funciona en modo local, con acceso al historial y a todas las pantallas de gestión. No se necesita Worker. Si vienes de la versión anterior, exporta tus datos antes de cambiar de versión. En Configuración puedes combinar o reemplazar desde JSON. Las copias antiguas no incluían turnos ni suscripciones. Combinar conserva el perfil actual y los registros existentes con el mismo ID. Reemplazar requiere confirmación.

## Activar Gemini

1. Guarda `GEMINI_API_KEY` en `worker/.dev.vars` para desarrollo. En producción ejecuta `npx wrangler secret put GEMINI_API_KEY` desde `worker/`. La clave pertenece exclusivamente al Worker.
2. Revisa el dominio y `ALLOWED_ORIGINS` en `worker/wrangler.jsonc`. Ejecuta `npm run dev:worker` desde la raíz o publica con `npm run deploy -w worker`.
3. Para desarrollo escribe `VITE_API_URL=http://localhost:8787` en `frontend/.env.local` y reinicia Vite. En GitHub Pages configura el secreto de Actions `VITE_API_URL` con el origen HTTPS del Worker, sin añadir /api. El flujo de main publica frontend/dist en gh-pages con rutas relativas y conserva el dominio personalizado.
4. En Chat elige modelo, escribe o pulsa Hablar. El micrófono requiere HTTPS o localhost. Detén la sesión para cortar la captura. Los modelos disponibles dependen del proyecto, región, cuota y nivel de facturación.

## Referencias de Google

| Uso | Modelo predeterminado | Alternativa |
| --- | --- | --- |
| [Texto y herramientas](https://github.com/google-gemini/gemini-skills/tree/main/skills/gemini-api-dev) | gemini-3.5-flash-lite | gemini-3.8-flash |
| [Voz y herramientas](https://github.com/google-gemini/gemini-skills/tree/main/skills/gemini-live-api-dev) | gemini-4-live | gemini-live-1, de pago |
| [Recuerdos](https://github.com/google-gemini/gemini-skills/tree/main/skills/gemini-embeddings-rag) | gemini-embedding-2 | palabras clave locales |

Revisión consultada de google-gemini/gemini-skills en GitHub [f4f25e3](https://github.com/google-gemini/gemini-skills/tree/f4f25e3c8b55af599231b0a00f97dfd56d031cb2).

Consulta [arquitectura](docs/ARCHITECTURE.md), [API](docs/API.md), [seguridad](docs/SECURITY.md) y [pruebas](docs/VALIDATION.md).
