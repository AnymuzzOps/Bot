import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { apiData } from '../frontend/src/lib/api'
import { execute } from '../frontend/src/lib/gemini'
import worker from '../worker/src/index'

const get = (key: string) => apiData<any>('/api/' + key)
const post = (key: string, body: unknown) => apiData<any>('/api/' + key, { method: 'POST', body })
test('acciones desde el chat, confirmación y resúmenes', async () => {
  globalThis.confirm = () => true
  const records = {
    tasks: { title: 'Prueba' },
    shopping: { name: 'Leche' },
    inventory: { name: 'Pan' },
    finances: { type: 'expense', amount: 10 },
    'recurring-expenses': { name: 'Luz', amount: 25 },
    calendar: { label: 'Libre', shift_type: 'day_off', shift_date: '2026-11-15' },
    memories: { key: 'Color', value: 'Rojo' },
  }
  for (const [seccion, data] of Object.entries(records)) {
    const response = await execute({
      name: 'gestionar',
      args: { accion: 'crear', seccion, datos: JSON.stringify(data) },
    })
    assert.ok(response.response.result)
    assert.equal((await get(seccion)).length, 1)
  }
  assert.equal((await get('dashboard')).finances.projected_balance, -35)
  assert.equal((await get('calendar?month=2026-10')).length, 0)
  const task = (await get('tasks'))[0]
  globalThis.confirm = () => false
  await execute({ name: 'gestionar', args: { accion: 'eliminar', seccion: 'tasks', id: task.id } })
  assert.deepEqual(await get('tasks'), [task])
  await assert.rejects(post('finances', { amount: -1, type: 'expense' }))
})
test('respaldo atómico y combinación sin duplicados', async () => {
  await Promise.all(['a', 'b'].map((content) => post('conversations', { role: 'user', content })))
  const data = await get('export')
  assert.equal(data.tables.conversations.length, 2)
  await post('import', { data, mode: 'merge' })
  assert.deepEqual(await get('export'), data)
  const broken = structuredClone(data)
  broken.tables.tasks = []
  broken.tables.conversations = [{}]
  await assert.rejects(post('import', { data: broken, mode: 'replace' }))
  assert.deepEqual(await get('export'), data)
  await post('tasks', { title: 'temporal' })
  await post('import', { data, mode: 'replace' })
  assert.deepEqual(await get('export'), data)
})
test('Worker limita origen y modelos, restringe el token y oculta secretos', async (t) => {
  const env = {
    ALLOWED_ORIGINS: 'https://bot.test',
    JARVIS_ACCESS_TOKEN: 'z'.repeat(48),
    LIVE_LIMIT: { limit: async () => ({ success: true }) },
    GEMINI_API_KEY: 'secret',
    LIMIT: { limit: async () => ({ success: true }) },
  }
  const send = (body: object, origin = env.ALLOWED_ORIGINS) =>
    worker.request(
      '/api/gemini',
      {
        method: 'POST',
        headers: {
          origin,
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + env.JARVIS_ACCESS_TOKEN,
        },
        body: JSON.stringify(body),
      },
      env,
    )
  const q = { kind: 'live', model: 'gemini-4-live' }
  assert.equal((await send(q, 'https://bad.test')).status, 403)
  assert.equal((await send({ ...q, model: 'bad' })).status, 400)
  const calls = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ name: 'auth_tokens/abc', other: 'secret' }),
  )
  assert.deepEqual(await (await send(q)).json(), { name: 'auth_tokens/abc' })
  const [url, options] = calls.mock.calls[0].arguments
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/auth_tokens')
  const payload = JSON.parse(options.body)
  assert.equal(payload.uses, 1)
  assert.equal(payload.bidiGenerateContentSetup.model, 'models/gemini-4-live')
  const declarations = payload.bidiGenerateContentSetup.tools[0].functionDeclarations
  assert.deepEqual(
    declarations.map((fn: { name: string }) => fn.name),
    ['gestionar', 'resolver_voz', 'perfil_voz'],
  )
  assert.ok(declarations.every((fn: { behavior: string }) => fn.behavior === 'BLOCKING'))
  calls.mock.mockImplementation(async () => Response.json({ name: 'invalid' }))
  assert.match(await (await send(q)).text(), /token Live válido/)
  calls.mock.mockImplementation(async () => new Response('secret', { status: 429 }))
  const exhausted = await send(q)
  assert.equal(exhausted.status, 429)
  assert.match(await exhausted.text(), /Token efímero.*Google HTTP 429/)
  const response = await send({ kind: 'embed', text: 'hola' })
  assert.equal(response.status, 429)
  assert.doesNotMatch(await response.text(), /secret/)
})

test('Worker privado, preflight, cuota general y cuota Live', async (t) => {
  const token = 'x'.repeat(40)
  const origin = 'https://anymuzzops.github.io'
  const env = {
    ALLOWED_ORIGINS: origin,
    GEMINI_API_KEY: 'dummy',
    JARVIS_ACCESS_TOKEN: token,
    LIMIT: { limit: async () => ({ success: true }) },
    LIVE_LIMIT: { limit: async () => ({ success: false }) },
  }
  const google = t.mock.method(globalThis, 'fetch', async () => Response.json({ embedding: { values: [1, 0] } }))
  const send = (auth = '', body: object = { kind: 'embed', text: 'hola' }) =>
    worker.request(
      '/api/gemini',
      {
        method: 'POST',
        headers: {
          origin,
          'Content-Type': 'application/json',
          ...(auth ? { Authorization: 'Bearer ' + auth } : {}),
        },
        body: JSON.stringify(body),
      },
      env,
    )
  const preflight = await worker.request(
    '/api/gemini',
    {
      method: 'OPTIONS',
      headers: {
        origin,
        'Access-Control-Request-Headers': 'authorization,content-type',
        'Access-Control-Request-Method': 'POST',
      },
    },
    env,
  )
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin)
  assert.match(preflight.headers.get('Access-Control-Allow-Methods')!, /POST/)
  assert.match(preflight.headers.get('Access-Control-Allow-Headers')!, /Authorization/)
  const denied = await send()
  assert.equal(denied.status, 401)
  assert.equal(denied.headers.get('Access-Control-Allow-Origin'), origin)
  assert.equal((await send('invalid')).status, 401)
  assert.equal((await send(token, { kind: 'live', model: 'gemini-4-live' })).status, 429)
  assert.equal(google.mock.callCount(), 0)
  assert.equal((await send(token)).status, 200)
  const [url, options] = google.mock.calls[0].arguments
  assert.match(url, /gemini-embedding-2:embedContent$/)
  assert.equal(options.headers['x-goog-api-key'], 'dummy')
  assert.doesNotMatch(JSON.stringify(options), new RegExp(token))
  env.JARVIS_ACCESS_TOKEN = ''
  assert.equal((await send()).status, 503)
  env.LIMIT.limit = async () => ({ success: false })
  assert.equal((await send()).status, 429)
  env.GEMINI_API_KEY = ''
  assert.equal((await send()).status, 503)
  assert.equal(google.mock.callCount(), 1)
})

test('gestión por sección, edición, consulta y eliminación confirmada', async () => {
  globalThis.confirm = () => true
  const act = async (seccion: string, accion: string, id?: string, datos?: object) => {
    const result = await execute({
      name: 'gestionar',
      args: { seccion, accion, ...(id ? { id } : {}), ...(datos ? { datos: JSON.stringify(datos) } : {}) },
    })
    assert.ok(!result.response.error, result.response.error)
    return result.response.result as any
  }
  const patches = {
    tasks: { status: 'completed' },
    shopping: { purchased: true },
    inventory: { quantity: 2 },
    finances: { amount: 25 },
    'recurring-expenses': { is_active: false },
    calendar: { shift_type: 'morning' },
    memories: { value: 'Verde' },
  }
  for (const [section, patch] of Object.entries(patches)) {
    const [row] = await act(section, 'listar')
    const updated = await act(section, 'editar', row.id, patch)
    for (const [key, value] of Object.entries(patch)) assert.equal(updated[key], value)
    if (section === 'calendar') assert.equal(updated.is_day_off, false)
    await act(section, 'eliminar', row.id)
    assert.deepEqual(await act(section, 'listar'), [])
  }
  await act('profile', 'editar', undefined, { full_name: 'Local', currency: 'USD' })
  assert.equal((await act('profile', 'listar')).currency, 'USD')
  assert.equal((await act('dashboard', 'listar')).finances.expense, 0)
  assert.equal((await act('conversations', 'listar')).length, 2)
  assert.ok(
    (await execute({ name: 'gestionar', args: { seccion: 'conversations', accion: 'eliminar' } })).response.error,
  )
})

test('Transporte Google sin redirecciones, con diagnóstico seguro de errores', async (t) => {
  const key = 'clave-no-publicar'
  const env = {
    ALLOWED_ORIGINS: 'https://bot.test',
    JARVIS_ACCESS_TOKEN: 'v'.repeat(40),
    GEMINI_API_KEY: key,
    LIMIT: { limit: async () => ({ success: true }) },
  }
  const logs = t.mock.method(console, 'error', () => {})
  const google = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
  )
  const send = () =>
    worker.request(
      '/api/gemini',
      {
        method: 'POST',
        headers: {
          origin: env.ALLOWED_ORIGINS,
          Authorization: 'Bearer ' + env.JARVIS_ACCESS_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          kind: 'chat',
          model: 'gemini-3.5-flash-lite',
          contents: [{ role: 'user', parts: [{ text: 'mensaje-privado' }] }],
        }),
      },
      env,
    )
  assert.equal((await send()).status, 200)
  const [url, opts] = google.mock.calls[0].arguments
  assert.equal(
    url,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
  )
  assert.equal(opts.redirect, 'manual')
  assert.equal(opts.headers['x-goog-api-key'], key)
  const cases = [
    [
      502,
      'REDIRECT',
      async () => new Response(null, { status: 302, headers: { Location: 'https://example.org/' + key } }),
    ],
    [
      403,
      'API_KEY_INVALID',
      async () =>
        Response.json({ error: { message: key, details: [{ reason: 'API_KEY_INVALID' }] } }, { status: 403 }),
    ],
    [502, 'INVALID_JSON', async () => new Response('<html>' + key)],
    [502, 'EMPTY_BODY', async () => new Response('')],
    [
      502,
      'DNS',
      async () => {
        throw new TypeError('ENOTFOUND ' + key)
      },
    ],
    [
      504,
      'TIMEOUT',
      async () => {
        throw new DOMException(key, 'TimeoutError')
      },
    ],
  ] as const
  for (const [status, code, respond] of cases) {
    google.mock.mockImplementation(respond)
    const res = await send()
    assert.equal(res.status, status)
    const report = await res.json()
    const log = logs.mock.calls.at(-1)!.arguments[0]
    assert.equal(log.code, code)
    assert.ok(report.error.includes(log.id))
    assert.ok(report.error.includes(code))
    for (const sensitive of [key, env.JARVIS_ACCESS_TOKEN, 'mensaje-privado'])
      assert.ok(!JSON.stringify([report, log]).includes(sensitive))
  }
  assert.equal(google.mock.callCount(), cases.length + 1)
})
