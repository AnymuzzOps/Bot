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

1. En Cloudflare → Workers & Pages abre el Worker existente **jarvis** en la cuenta del subdominio **benjamincorrales20**. En Settings → Domains & Routes comprueba que workers.dev está activo en `https://jarvis.benjamincorrales20.workers.dev`. Wrangler apunta solo a jarvis y no declara dominios personalizados.
2. En Settings → Variables and Secrets añade como **Secret** `GEMINI_API_KEY` y `JARVIS_ACCESS_TOKEN`. Usa una clave de Google restringida a la API de Gemini y un token independiente generado con `openssl rand -hex 32`. Guarda el token en un gestor de contraseñas. No pongas estos secretos en GitHub, archivos del cliente ni variables VITE.
3. Desde la raíz de esta revisión ejecuta `npm ci`, luego `cd worker`, `npx wrangler login` y `npx wrangler whoami`. Comprueba la cuenta antes de ejecutar `npm run deploy`. No uses otro nombre ni entorno. El despliegue incluye la lista de orígenes y los dos límites de wrangler.jsonc. Si la cuenta tiene varios proyectos, selecciona la cuenta correcta con CLOUDFLARE_ACCOUNT_ID.
4. En GitHub → Settings → Secrets and variables → Actions → **Variables** fija `VITE_API_URL` a `https://jarvis.benjamincorrales20.workers.dev`, sin /api. El flujo usa esa misma URL por defecto e ignora el secreto antiguo del mismo nombre. En Settings → Pages selecciona Deploy from a branch, gh-pages y / (root). Deja vacío Custom domain y activa HTTPS para publicar en [https://anymuzzops.github.io/Bot/](https://anymuzzops.github.io/Bot/). Fusionar en main ejecuta Deploy frontend to GitHub Pages.
5. Abre Configuración → Acceso privado a Jarvis e introduce únicamente el token de acceso. Se descarta al recargar. La aplicación valida el token al usar IA. Para voz, pulsa Hablar y autoriza el micrófono. Verifica las pruebas reales de [validación](docs/VALIDATION.md).

Sin token se mantienen las secciones locales. Los ensayos de IA en Chromium usan respuestas simuladas y no necesitan credenciales. En producción el acceso a modelos y sus cuotas depende de la región, el proyecto y el plan de Google.

## Referencias de Google

| Uso | Modelo predeterminado | Alternativa |
| --- | --- | --- |
| [Texto y herramientas](https://github.com/google-gemini/gemini-skills/tree/main/skills/gemini-api-dev) | gemini-3.5-flash-lite | gemini-3.8-flash |
| [Voz y herramientas](https://github.com/google-gemini/gemini-skills/tree/main/skills/gemini-live-api-dev) | gemini-4-live | gemini-live-1, de pago |
| [Recuerdos](https://github.com/google-gemini/gemini-skills/tree/main/skills/gemini-embeddings-rag) | gemini-embedding-2 | palabras clave locales |

Revisión consultada de google-gemini/gemini-skills en GitHub [f4f25e3](https://github.com/google-gemini/gemini-skills/tree/f4f25e3c8b55af599231b0a00f97dfd56d031cb2).

Consulta [arquitectura](docs/ARCHITECTURE.md), [API](docs/API.md), [seguridad](docs/SECURITY.md) y [pruebas](docs/VALIDATION.md).
