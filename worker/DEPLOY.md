# Cloudflare Workers Builds · jarvis

Antes del primer despliegue con esta configuración, abre **Workers & Pages → jarvis → Settings → Variables and Secrets** en producción. Si faltan, vuelve a crear `GEMINI_API_KEY` y `JARVIS_ACCESS_TOKEN` como **Secret** y guarda los cambios en la versión activa. Los secretos de compilación no se convierten en secretos de runtime. No guardes sus valores en GitHub.

En **Settings → Builds** configura lo siguiente.

| Campo | Valor |
| --- | --- |
| Rama de producción | `main` |
| Directorio raíz | `/` (raíz del repositorio) |
| Instalación | Automática con `npm ci` desde el lockfile raíz, incluidas las dependencias de desarrollo |
| Comando de compilación | Dejar vacío. Wrangler empaqueta durante el despliegue |
| Comando de despliegue | `npm run deploy --workspace worker` |

El comando usa Wrangler 4.176.0 del lockfile y lee `worker/wrangler.jsonc`. No añadas `--env`, `--name`, `--var` ni `--secrets-file`. El destino es el Worker existente `jarvis`.

Wrangler conserva los secretos y `keep_vars` conserva también variables de texto y JSON del panel. El archivo controla `ALLOWED_ORIGINS`. Con `secrets.required`, Wrangler solicita heredar ambos nombres y el despliegue falla si faltan. Esto no recupera valores eliminados.

Después del despliegue, comprueba los dos nombres y el tipo **Secret** en la versión activa de producción. El resumen de variables de una compilación en seco no confirma qué secretos existen en Cloudflare.
