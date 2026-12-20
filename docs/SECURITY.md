# Seguridad y privacidad

- Configura GEMINI_API_KEY con Wrangler. Toda variable VITE se incorpora al cliente. Nunca incluyas claves en el frontend, en el respaldo ni en el repositorio.
- El Worker comprueba el origen y limita a 60 peticiones por minuto por IP mediante Cloudflare. Un cliente externo puede falsificar Origin. Fija cuotas y alertas de gasto en Google y ajusta los límites de Cloudflare antes de exponer el servicio.
- El token de voz permite iniciar una sesión durante un minuto y expira a los 30 minutos. No registres la URL del WebSocket.
- Al usar IA se envían a Google mensajes, contexto reciente, recuerdos para indexación o consulta y resultados de herramientas. El audio viaja directamente a Google durante Live.
- Los datos locales y las copias JSON están sin cifrar. Cualquier persona con acceso al perfil del navegador puede consultarlos. Borrar los datos del sitio elimina la base. Conserva copias privadas y usa un origen dedicado, ya que IndexedDB se comparte entre rutas del mismo origen.
