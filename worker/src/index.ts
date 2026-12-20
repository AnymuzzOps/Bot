import { bearerAuth } from 'hono/bearer-auth'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { embedding, textModels, liveModels, tools, instructions } from './models'

type Env = {
  GEMINI_API_KEY: string
  ALLOWED_ORIGINS: string
  LIMIT: RateLimit
  LIVE_LIMIT: RateLimit
  JARVIS_ACCESS_TOKEN?: string
}
const app = new Hono<{ Bindings: Env }>()
app.use('*', async (c, next) => {
  if (c.req.path !== '/api/gemini') return c.notFound()
  const origin = c.req.header('Origin')
  if (
    !origin ||
    !(c.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((x) => x.trim())
      .includes(origin)
  )
    return c.text('Origen no permitido', 403)
  c.header('Access-Control-Allow-Origin', origin)
  c.header('Vary', 'Origin')
  c.header('Cache-Control', 'no-store')
  c.header(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Accept, Accept-Language, Content-Language',
  )
  c.header('Access-Control-Allow-Methods', 'POST, OPTIONS')
  if (c.req.method === 'OPTIONS') return c.body(null, 204)
  if (c.req.method !== 'POST') return c.json({ error: 'Método no permitido.' }, 405)
  if (!c.env.GEMINI_API_KEY) return c.json({ error: 'Gemini sin configurar.' }, 503)
  const { success } = await c.env.LIMIT.limit({ key: c.req.header('CF-Connecting-IP') || 'local' })
  if (!success) return c.json({ error: 'Límite local. Espera un minuto.' }, 429, { 'Retry-After': '60' })
  const token = c.env.JARVIS_ACCESS_TOKEN
  if (
    !token ||
    !/^[a-zA-Z0-9_-]{32,}$/.test(token) ||
    token === c.env.GEMINI_API_KEY ||
    token.startsWith('AIza')
  ) {
    return c.json({ error: 'Revisa la configuración de Jarvis.' }, 503)
  }
  return bearerAuth<{ Bindings: Env }>({ token })(c, next)
})
app.use('*', bodyLimit({ maxSize: 512 * 1024 }))
const schema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('chat'),
    model: z.enum(textModels),
    contents: z
      .array(z.object({ role: z.enum(['user', 'model']), parts: z.array(z.record(z.string(), z.unknown())) }))
      .min(1)
      .max(48),
  }),
  z.object({ kind: z.literal('embed'), text: z.string().min(1).max(8000) }),
  z.object({ kind: z.literal('live'), model: z.enum(liveModels) }),
])
app.post('/api/gemini', async (c) => {
  const parsed = schema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ error: 'Solicitud inválida.' }, 400)
  const q = parsed.data
  if (q.kind === 'live') {
    const { success } = await c.env.LIVE_LIMIT.limit({ key: c.req.header('CF-Connecting-IP') || 'local' })
    if (!success)
      return c.json({ error: 'Límite de sesiones de voz. Espera un minuto.' }, 429, { 'Retry-After': '60' })
  }
  const systemInstruction = { parts: [{ text: instructions() }] }
  const [endpoint, body] =
    q.kind === 'chat'
      ? [
          'models/' + q.model + ':generateContent',
          { contents: q.contents, systemInstruction, tools, generationConfig: { maxOutputTokens: 4096 } },
        ]
      : q.kind === 'embed'
        ? [
            'models/' + embedding + ':embedContent',
            { content: { parts: [{ text: q.text }] }, outputDimensionality: 768 },
          ]
        : [
            'auth_tokens',
            {
              uses: 1,
              expireTime: new Date(Date.now() + 1800000).toISOString(),
              newSessionExpireTime: new Date(Date.now() + 60000).toISOString(),
              bidiGenerateContentSetup: {
                model: 'models/' + q.model,
                generationConfig: { responseModalities: ['AUDIO'] },
                inputAudioTranscription: {},
                outputAudioTranscription: {},
                tools,
                systemInstruction,
              },
            },
          ]
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/' + endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': c.env.GEMINI_API_KEY },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
    })
    if (!res.ok && q.kind === 'live') {
      const hint =
        res.status === 429
          ? 'Cuota de Google agotada.'
          : res.status === 403 || res.status === 401
            ? 'Comprueba los permisos de la clave de Gemini.'
            : res.status === 404
              ? 'Comprueba la disponibilidad del modelo y de auth_tokens.'
              : res.status === 400
                ? 'Google rechazó la clave o la configuración de Live.'
                : 'Google no pudo emitir el token.'
      return c.json(
        { error: 'Token efímero · ' + q.model + ' · Google HTTP ' + res.status + '. ' + hint },
        res.status === 429 ? 429 : 502,
      )
    }
    if (!res.ok)
      return c.json(
        {
          error:
            res.status === 429
              ? 'Cuota agotada. Cambia de modelo o espera.'
              : res.status === 403
                ? 'Revisa los permisos de Gemini.'
                : 'Gemini rechazó la solicitud (' + res.status + ').',
          retry: [429, 503, 404].includes(res.status),
        },
        res.status === 429 ? 429 : 502,
      )
    const result = await res.json<{ name?: string }>()
    if (q.kind === 'live' && (typeof result?.name !== 'string' || !/^auth_tokens\/\S+$/.test(result.name)))
      return c.json({ error: 'Token efímero · Google no devolvió un token Live válido.' }, 502)
    if (q.kind === 'live') return c.json({ name: result.name })
    const data = result as { candidates?: unknown[]; embedding?: { values?: number[] } }
    if (q.kind === 'embed') return c.json({ embedding: { values: data.embedding?.values } })
    return c.json({ candidates: data.candidates })
  } catch (error) {
    if (q.kind === 'live') {
      const reason =
        error instanceof Error && error.name === 'TimeoutError'
          ? 'Tiempo de espera agotado.'
          : 'Sin respuesta válida de Google.'
      return c.json({ error: 'Token efímero · POST /v1beta/auth_tokens · ' + reason }, 502)
    }
    return c.json({ error: 'No se pudo conectar con Gemini.' }, 502)
  }
})
export default app
