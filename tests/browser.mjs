// Run against a locally served build at /Bot/. No traffic to production services.
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
const offline = process.argv.includes('--offline')
process.env.VITE_API_URL = offline ? '' : 'https://jarvis.benjamincorrales20.workers.dev'
process.env.VITE_BASE_PATH = '/Bot/'
const outDir = await mkdtemp(join(tmpdir(), 'bot-dist-'))
await build({ root: 'frontend', build: { outDir }, logLevel: 'error' })
const server = await preview({
  root: 'frontend',
  base: '/Bot/',
  build: { outDir },
  preview: { host: '127.0.0.1', port: 0 },
})
const root = 'http://127.0.0.1:' + server.httpServer.address().port + '/Bot/'
const folder = await mkdtemp(join(tmpdir(), 'bot-'))
const launch = () =>
  chromium.launchPersistentContext(folder, {
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    headless: true,
    viewport: { width: 390, height: 844 },
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
let context = await launch()
const errors = []
const token = 't'.repeat(48)
let embeds = 0
let liveFailure = ''
let audio = false
let liveSocket
let frames = 0
const toolReplies = []
const modalMessages = []
const dialogs = []
function say(text, id, name, args) {
  liveSocket.send(JSON.stringify({ serverContent: { inputTranscription: { text, finished: true } } }))
  liveSocket.send(JSON.stringify({ toolCall: { functionCalls: [{ id, name, args }] } }))
}
async function reply(id, text) {
  for (let i = 0; i < 100 && !toolReplies.some((r) => r.id === id); i++)
    await new Promise((resolve) => setTimeout(resolve, 30))
  const response = toolReplies.find((r) => r.id === id)
  assert.ok(response, id)
  liveSocket.send(
    JSON.stringify({
      serverContent: {
        outputTranscription: { text },
        modelTurn: { parts: [{ inlineData: { data: 'AAAAAA==' } }] },
        turnComplete: true,
      },
    }),
  )
  return response.response
}
const models = []
async function setup() {
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => {
    dialogs.push(d.message())
    return d.accept()
  })
  await page.route('**/*', async (r) => {
    const req = r.request()
    if (req.url().startsWith(root)) return r.continue()
    if (offline || req.url() !== 'https://jarvis.benjamincorrales20.workers.dev/api/gemini') {
      errors.push('Solicitud externa inesperada')
      return r.abort()
    }
    const q = req.postDataJSON()
    if (req.headers().authorization !== 'Bearer ' + token) return r.fulfill({ status: 401, json: {} })
    if (q.kind === 'chat' && q.contents[0].parts[0].text === 'Responde únicamente OK.') {
      assert.equal(q.contents.length, 1)
      return r.fulfill({ json: { candidates: [{ content: { parts: [{ text: 'OK' }] } }] } })
    }
    if (q.kind === 'live' && liveFailure === 'network') return r.abort()
    if (q.kind === 'live' && liveFailure === 'token') return r.fulfill({ json: {} })
    if (q.kind === 'live') return r.fulfill({ json: { name: 'auth_tokens/mock' } })
    if (q.kind === 'embed') {
      embeds++
      return r.fulfill({ json: { embedding: { values: [1, 0] } } })
    }
    models.push(q.model)
    if (models.length === 1) return r.fulfill({ status: 429, json: { error: 'Cuota', retry: true } })
    const part = q.contents.at(-1).parts[0].functionResponse
      ? { text: 'Tarea guardada' }
      : {
          functionCall: {
            name: 'gestionar',
            args: { accion: 'crear', seccion: 'tasks', datos: '{"title":"Visita local"}' },
          },
        }
    return r.fulfill({ json: { candidates: [{ content: { role: 'model', parts: [part] } }] } })
  })
  await page.routeWebSocket(/.*/, (ws) => {
    assert.match(ws.url(), /BidiGenerateContentConstrained\?access_token=auth_tokens%2Fmock$/)
    liveSocket = ws
    ws.onMessage((data) => {
      const msg = JSON.parse(data)
      if (msg.setup && liveFailure === 'socket') return ws.close({ code: 1008 })
      if (msg.setup) ws.send('{"setupComplete":{}}')
      if (msg.realtimeInput?.audio) frames++
      if (msg.toolResponse) toolReplies.push(...msg.toolResponse.functionResponses)
      if (msg.realtimeInput?.text) modalMessages.push(msg.realtimeInput.text)
      if (msg.realtimeInput?.audio && !audio) {
        assert.equal(msg.realtimeInput.audio.mimeType, 'audio/pcm;rate=16000')
        assert.equal(Buffer.from(msg.realtimeInput.audio.data, 'base64').length, 3200)
        audio = true
        ws.send(
          JSON.stringify({
            serverContent: {
              inputTranscription: { text: 'voz de prueba' },
              outputTranscription: { text: 'audio recibido' },
              modelTurn: { parts: [{ inlineData: { data: 'AAAAAA==' } }] },
              turnComplete: true,
            },
          }),
        )
      }
    })
  })
  await page.addInitScript(() => {
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (opts) => {
      const stream = await capture(opts)
      window.track = stream.getAudioTracks()[0]
      return stream
    }
  })
  return page
}
try {
  let p = await setup()
  const go = async (view) => p.goto(root + '#/' + view)
  await go('chat')
  if (offline) {
    await p.getByText('Modo local · Historial').waitFor()
    await go('tasks')
    await p.getByText('Nueva tarea', { exact: true }).first().click()
    await p.locator('form input').first().fill('Visita local')
    await p.locator('form button.primary').click()
    await p.getByText('Visita local').waitFor()
  } else {
    await go('settings')
    await p.getByLabel('Token de Jarvis').fill(token)
    await p.getByText('Usar token').click()
    await p.getByText('Probar conexión con Gemini').click()
    await p.getByText(/Texto · gemini-3.5-flash-lite respondió/).waitFor()
    await p.getByText(/Live · gemini-4-live emitió/).waitFor()
    assert.equal(await p.evaluate(() => window.track), undefined)
    await go('chat')
    await p.locator('textarea').fill('prueba')
    await p.locator('textarea').press('Enter')
    await p.getByText('Tarea guardada').waitFor()
    assert.deepEqual(models, ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.8-flash'])
    for (const [failure, expected] of [
      ['worklet', '/Bot/mic.js'],
      ['network', 'OPTIONS'],
      ['token', 'Token efímero'],
      ['socket', '1008'],
    ]) {
      liveFailure = failure
      if (failure === 'worklet')
        await p.evaluate(() => {
          const original = Worklet.prototype.addModule
          Worklet.prototype.addModule = async function () {
            Worklet.prototype.addModule = original
            throw new TypeError('Load failed')
          }
        })
      await p.getByText('Hablar').click()
      await p.getByRole('alert').filter({ hasText: expected }).waitFor()
      assert.equal(await p.evaluate(() => window.track.readyState), 'ended')
    }
    liveFailure = ''
    await p.getByText('Hablar').click()
    await p.getByText('audio recibido').waitFor()
    const socket = liveSocket
    const dialogCount = dialogs.length
    say('Soy Ana', 'profile', 'perfil_voz', { nombre: 'Ana' })
    await reply('profile', 'Hola Ana')
    await p.getByText('Perfil de voz · Ana').waitFor()
    say('Agrega pan a la lista de compras', 'add', 'gestionar', {
      seccion: 'shopping',
      accion: 'crear',
      datos: '{"name":"Pan"}',
    })
    assert.match((await reply('add', 'Agregué pan.')).result.mensaje, /realizada/)
    await p.getByText('Agregué pan.').waitFor()
    say('Qué falta comprar', 'list', 'gestionar', { seccion: 'shopping', accion: 'listar' })
    const [pan] = (await reply('list', 'Pan')).result
    const remove = { seccion: 'shopping', accion: 'eliminar', id: pan.id }
    say('Elimina el pan', 'delete', 'gestionar', remove)
    assert.ok((await reply('delete', '¿Confirmas eliminar pan?')).result.pendiente)
    const modal = p.getByRole('dialog')
    await modal.waitFor()
    assert.doesNotMatch(await modal.innerText(), /[{}]|created_at|updated_at/)
    const count = frames
    await p.waitForTimeout(420)
    assert.ok(frames > count)
    say('Confirmo', 'yes', 'resolver_voz', { aceptar: true })
    assert.match((await reply('yes', 'Eliminé pan.')).mensaje, /realizada/)
    await modal.waitFor({ state: 'hidden' })
    say('Qué queda', 'empty', 'gestionar', { seccion: 'shopping', accion: 'listar' })
    assert.deepEqual((await reply('empty', 'Lista vacía.')).result, [])
    say('Anota un gasto de 20', 'expense', 'gestionar', {
      seccion: 'finances',
      accion: 'crear',
      datos: '{"type":"expense","amount":20}',
    })
    await reply('expense', '¿Registro el gasto?')
    await modal.getByText('Cancelar', { exact: true }).click()
    await modal.waitFor({ state: 'hidden' })
    await p.waitForTimeout(100)
    assert.match(modalMessages[0], /cancelada/)
    assert.equal(dialogs.length, dialogCount)
    assert.equal(socket, liveSocket)
    assert.equal(await p.evaluate(() => window.track.readyState), 'live')
    await p.getByText(/Detener/).click()
    assert.equal(await p.evaluate(() => window.track.readyState), 'ended')
  }
  await go('memory')
  await p.getByText('Nuevo recuerdo', { exact: true }).click()
  await p.locator('form input').first().fill('Color')
  await p.locator('form textarea').fill('Azul')
  await p.getByText('Guardar recuerdo').click()
  await p.getByText('Azul', { exact: true }).waitFor()
  if (!offline) {
    await p.getByPlaceholder('Buscar recuerdos…').fill('Preferencia')
    for (let i = 0; i < 2; i++) {
      await p.getByText('Buscar por significado').click()
      await p.getByText('Azul', { exact: true }).waitFor()
      await p.getByText('Buscar por significado').waitFor()
    }
    assert.equal(embeds, 3)
  }
  await go('settings')
  const download = p.waitForEvent('download')
  await p.getByText('Exportar JSON').click()
  const backup = await readFile(await (await download).path(), 'utf8')
  assert.ok(!backup.includes(token))
  assert.equal(JSON.parse(backup).data.tables.memories[0].value, 'Azul')
  assert.ok(!(await p.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).includes(token))
  await context.close()
  context = await launch()
  p = await setup()
  await go('memory')
  await p.getByText('Azul', { exact: true }).waitFor()
  await go('tasks')
  await p.getByText('Visita local').waitFor()
  if (!offline) {
    await go('chat')
    await p.getByText('voz de prueba').waitFor()
    await p.getByText('Hablar').click()
    await p.getByText(/Jarvis requiere/).waitFor()
    assert.equal(await p.evaluate(() => window.track), undefined)
  }
  for (const route of ['calendar', 'inventory', 'shopping', 'finances', 'settings', 'dashboard']) {
    await go(route)
    await p.locator('h1').waitFor()
  }
  assert.deepEqual(errors, [])
  console.log(offline ? 'Local OK' : 'IA simulada OK')
} finally {
  await context.close()
  await server.close()
}
