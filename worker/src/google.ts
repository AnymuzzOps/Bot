// Only return diagnostics derived from fixed labels. Google error messages, request
// bodies, URLs in exceptions and redirect targets can contain private data.
const hints: Record<string, string> = {
  API_KEY_INVALID: 'Clave de Google inválida.',
  API_KEY_EXPIRED: 'Clave de Google caducada.',
  API_KEY_SERVICE_BLOCKED: 'La clave no permite esta API.',
  API_KEY_HTTP_REFERRER_BLOCKED: 'La clave restringe el origen HTTP.',
  API_KEY_IP_ADDRESS_BLOCKED: 'La clave restringe la IP de salida.',
  SERVICE_DISABLED: 'API desactivada en el proyecto de Google.',
  BILLING_DISABLED: 'Facturación desactivada.',
  RATE_LIMIT_EXCEEDED: 'Límite de solicitudes de Google alcanzado.',
  INVALID_ARGUMENT: 'Google rechazó los parámetros de la solicitud.',
  PERMISSION_DENIED: 'Revisa los permisos de la clave y el proyecto.',
  UNAUTHENTICATED: 'Google rechazó la clave de API.',
  NOT_FOUND: 'Comprueba el modelo y la versión de la API.',
  RESOURCE_EXHAUSTED: 'Cuota de Google agotada.',
  FAILED_PRECONDITION: 'Comprueba los requisitos del proyecto y la región.',
  UNAVAILABLE: 'Servicio de Google temporalmente no disponible.',
  INTERNAL: 'Error interno de Google.',
  DEADLINE_EXCEEDED: 'Google agotó el tiempo de procesamiento.',
}

function reasonFor(data: any) {
  const error = data?.error
  const reasons = Array.isArray(error?.details) ? error.details.map((item: any) => item?.reason) : []
  return [...reasons, error?.status].find((reason) => typeof reason === 'string' && Object.hasOwn(hints, reason))
}

function networkReason(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (/invalid redirect/i.test(message)) return 'REDIRECT_MODE'
  if (/header/i.test(message)) return 'INVALID_HEADER'
  if (/dns|ENOTFOUND|EAI_AGAIN/i.test(message)) return 'DNS'
  if (/tls|ssl|certificate/i.test(message)) return 'TLS'
  if (/reset|disconnected|closed/i.test(message)) return 'CONNECTION_CLOSED'
  return error instanceof TypeError ? 'FETCH_TYPE_ERROR' : 'NETWORK'
}

export async function googleRequest(key: string, endpoint: string, body: object, model: string) {
  const path = '/v1beta/' + endpoint
  const operation = endpoint === 'auth_tokens' ? 'Token efímero' : 'Gemini'
  const started = Date.now()
  let stage = 'fetch'
  let upstream: number | undefined

  function fail(code: string, message: string, status: number, retry = false) {
    const id = crypto.randomUUID().slice(0, 8)
    console.error({
      event: 'gemini_request_failed',
      id,
      stage,
      path,
      model,
      code,
      upstream,
      elapsedMs: Date.now() - started,
    })
    const http = upstream ? 'Google HTTP ' + upstream + ' · ' : ''
    const error =
      operation + ' · ' + model + ' · POST ' + path + ' · ' + http + code + ' · ' + message + ' [' + id + ']'
    return { ok: false as const, status, payload: { error, retry } }
  }

  try {
    // With Jarvis's compatibility date workerd rejects redirect: 'error' before sending.
    // Manual mode keeps the key on the Google origin. Never follow a Location header.
    const response = await fetch('https://generativelanguage.googleapis.com' + path, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'x-goog-api-key': key.trim() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
    })
    upstream = response.status
    stage = 'http'
    if (upstream >= 300 && upstream < 400)
      return fail('REDIRECT', 'Redirección bloqueada para proteger la clave.', 502)

    stage = 'read'
    const text = await response.text()
    stage = 'json'
    let data
    try {
      data = JSON.parse(text)
    } catch {
      if (response.ok)
        return fail(text.trim() ? 'INVALID_JSON' : 'EMPTY_BODY', 'Google no devolvió JSON válido.', 502)
    }
    if (!response.ok) {
      stage = 'http'
      const reason = reasonFor(data)
      // 401 is reserved for Jarvis authentication. A Google failure must not erase the user's token.
      const status = upstream === 401 ? 403 : upstream >= 400 && upstream <= 599 ? upstream : 502
      return fail(
        reason || 'GOOGLE_HTTP',
        reason ? hints[reason] : data ? 'Google rechazó la solicitud.' : 'Respuesta de error sin JSON válido.',
        status,
        [429, 503, 404].includes(upstream),
      )
    }
    stage = 'validate'
    if (endpoint === 'auth_tokens') {
      if (typeof data?.name !== 'string' || !/^auth_tokens\/\S+$/.test(data.name))
        return fail('INVALID_TOKEN', 'Google no devolvió un token Live válido.', 502)
      return { ok: true as const, payload: { name: data.name } }
    }
    if (endpoint.endsWith(':embedContent')) {
      if (!Array.isArray(data?.embedding?.values) || !data.embedding.values.length)
        return fail('INVALID_EMBEDDING', 'Falta el vector de Google.', 502)
      return { ok: true as const, payload: { embedding: { values: data.embedding.values } } }
    }
    if (data?.promptFeedback?.blockReason) return fail('BLOCKED', 'Google bloqueó la solicitud.', 422)
    if (!Array.isArray(data?.candidates) || !data.candidates.length)
      return fail('NO_CANDIDATES', 'Google no devolvió candidatos.', 502)
    return { ok: true as const, payload: { candidates: data.candidates } }
  } catch (error) {
    if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))
      return fail('TIMEOUT', 'Tiempo de espera agotado (45 s).', 504)
    return fail(
      networkReason(error),
      stage === 'read' ? 'Error al leer la respuesta de Google.' : 'Fallo de transporte entre Jarvis y Google.',
      502,
    )
  }
}
