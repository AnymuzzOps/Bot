import { voiceInstructions, voiceTools } from './voice'
import { bearerAuth } from 'hono/bearer-auth'
import { googleRequest } from './google'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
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
  if (!c.env.GEMINI_API_KEY?.trim()) return c.json({ error: 'Gemini sin configurar.' }, 503)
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
                tools: voiceTools,
                systemInstruction: voiceInstructions(),
              },
            },
          ]
  const result = await googleRequest(c.env.GEMINI_API_KEY, endpoint, body, q.kind === 'embed' ? embedding : q.model)
  if (!result.ok) return c.json(result.payload, result.status as ContentfulStatusCode)
  return c.json(result.payload)
})
export default app
