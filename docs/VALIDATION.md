# Validación

Desde la raíz ejecuta `npm ci`, `npm test` y `npm run build`. Para comprobar el paquete de Cloudflare sin publicar ejecuta `npx wrangler deploy --dry-run` en worker.

1. Sin VITE_API_URL abre el panel, crea una tarea y recarga. Comprueba que la tarea persiste y el chat muestra el historial local.
2. Exporta una copia, modifica los datos y prueba combinar, cancelar el reemplazo y restaurar. Una copia dañada debe dejar el estado intacto.
3. Con Worker y cuota de prueba pide guardar un recuerdo y búscalo con un sinónimo. Rechaza una eliminación y comprueba el registro.
4. En HTTPS concede permiso de micrófono, habla, interrumpe la reproducción y detén la sesión. Comprueba transcripciones, cierre de captura y ausencia de claves persistentes en la red del navegador.
5. Simula un 429 inicial en texto y comprueba que cambia el modelo sin duplicar escrituras. En Live cambia el selector si se agota la cuota.
