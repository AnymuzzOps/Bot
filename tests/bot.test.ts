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
    GEMINI_API_KEY: 'secret',
    LIMIT: { limit: async () => ({ success: true }) },
  }
  const send = (body: object, origin = env.ALLOWED_ORIGINS) =>
    worker.request(
      '/api/gemini',
      { method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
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
  calls.mock.mockImplementation(async () => new Response('secret', { status: 429 }))
  const response = await send({ kind: 'embed', text: 'hola' })
  assert.equal(response.status, 429)
  assert.doesNotMatch(await response.text(), /secret/)
})
