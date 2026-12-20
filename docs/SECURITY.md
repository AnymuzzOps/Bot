# Seguridad de Jarvis

Guarda GEMINI_API_KEY y JARVIS_ACCESS_TOKEN como secretos separados del Worker. Solo el Worker usa la clave de Google. El navegador recibe el token privado del usuario manualmente y lo envía a Jarvis en Authorization por HTTPS. No se incluye en la compilación, en IndexedDB ni en el respaldo. Quien conozca ese token compartido puede consumir cuota. Rótalo en Cloudflare para revocar el acceso. No compartas el token de Google.

Jarvis rechaza solicitudes sin autorización y restringe CORS a los orígenes de Pages definidos en wrangler.jsonc. Aplica por IP 60 solicitudes por minuto y un máximo adicional de 5 solicitudes de sesión Live por minuto. Los límites de Cloudflare son locales por centro de datos y no garantizan un tope de facturación. Revisa los límites y alertas del proyecto de Google en AI Studio y Google Cloud.

Live usa un token de un uso, con un minuto para iniciar sesión y caducidad de 30 minutos. Evita registrar cabeceras o URLs de conexión. El audio se envía directamente a Google. Gemini también recibe los mensajes, recuerdos para indexación y resultados de consultas necesarios para responder.

Los datos locales y los respaldos JSON no están cifrados. Cualquier persona con acceso al perfil del navegador puede consultarlos. Borrar datos del sitio elimina la base. Conserva copias privadas. IndexedDB se comparte entre rutas del mismo origen.
