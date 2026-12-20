# API de Gemini

El Worker exige Authorization Bearer con JARVIS_ACCESS_TOKEN y recibe POST /api/gemini con Content-Type application/json y un origen permitido. El cuerpo tiene un límite de 512 KiB. Las operaciones locales en frontend/src/lib/api.ts se ejecutan en el navegador.

| kind | Entrada adicional | Respuesta |
| --- | --- | --- |
| chat | model y contents de generateContent | candidates con texto o functionCall |
| embed | text | embedding.values de 768 dimensiones |
| live | model | name del token efímero |

El Worker fija el destino v1beta, el modelo de embeddings, la instrucción del sistema y la declaración gestionar. Los modelos autorizados se encuentran en worker/src/models.ts. El cliente devuelve las partes originales del modelo junto con functionResponse para conservar las firmas de razonamiento.

En texto se intenta una alternativa una vez ante 429, 503 o 404 de Google antes de ejecutar herramientas. Tras una escritura se evita repetir automáticamente la petición. En Live el usuario puede cambiar de modelo al terminar la sesión. Ante errores de embeddings se usa búsqueda local.
