import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { voiceActions, type Proposal } from '../frontend/src/lib/voiceActions'
import { apiData } from '../frontend/src/lib/api'
const list = (name: string) => apiData<any[]>('/api/' + name)
const create = (id: string, seccion: string, data: object) => ({
  id,
  name: 'gestionar',
  args: { accion: 'crear', seccion, datos: JSON.stringify(data) },
})
const confirmCall = (id: string) => ({ id, name: 'resolver_voz', args: { aceptar: true } })

test('Voz crea solo por petición expresa y conserva el turno para la confirmación', async () => {
  let modal: Proposal | null = null
  const actions = voiceActions(
    (p) => {
      modal = p
    },
    () => {},
    () => {},
  )
  try {
    const task = create('t', 'tasks', { title: 'Regar plantas' })
    await actions.run(task, 'Jarvis, crea una tarea: regar plantas.')
    await actions.run(task, 'Crea una tarea regar plantas')
    await actions.run(create('s', 'shopping', { name: 'Leche' }), 'Agrega leche a la lista de compras')
    await actions.run(
      create('m', 'memories', { key: 'Color', value: 'azul' }),
      'Recuerda que mi color favorito es azul',
    )
    assert.equal((await list('tasks')).length, 1)
    assert.equal((await list('shopping'))[0].name, 'Leche')
    assert.equal((await list('memories'))[0].value, 'azul')
    assert.equal(modal, null)
    const remove = {
      id: 'd',
      name: 'gestionar',
      args: { accion: 'eliminar', seccion: 'tasks', id: (await list('tasks'))[0].id },
    }
    await actions.run(remove, 'Elimina la tarea regar plantas')
    assert.ok(modal)
    assert.doesNotMatch((modal as Proposal).summary, /[{}]|created_at|updated_at/)
    await actions.run(confirmCall('tooSoon'), 'Confirmo')
    actions.turnComplete()
    await actions.run(confirmCall('ambiguous'), 'Creo que sí')
    assert.equal((await list('tasks')).length, 1)
    await actions.run(confirmCall('yes'), 'Sí, confirmo.')
    assert.equal((await list('tasks')).length, 0)
    assert.equal(modal, null)
  } finally {
    actions.close()
  }
})

test('Voz no acepta cambios sensibles, cancelados o fuera de sesión sin aprobación', async () => {
  const prompts: Proposal[] = []
  const actions = voiceActions(
    (p) => {
      if (p) prompts.push(p)
    },
    () => {},
    () => {},
  )
  const charge = create('expense', 'finances', { type: 'expense', amount: 100 })
  await actions.run(charge, 'Registra 100 de gastos')
  actions.turnComplete()
  await actions.run(confirmCall('no'), 'No confirmo')
  prompts[0].decide(true)
  await actions.run(create('private', 'memories', { key: 'Clave', value: '123456' }), 'Recuerda mi clave 123456')
  actions.cancel('private')
  prompts[1].decide(true)
  await actions.run(create('negative', 'shopping', { name: 'Café' }), 'No agregues café')
  actions.close()
  prompts[2].decide(true)
  assert.equal((await list('finances')).length, 0)
  assert.equal(
    (await list('memories')).some((x) => x.key === 'Clave'),
    false,
  )
  assert.equal(
    (await list('shopping')).some((x) => x.name === 'Café'),
    false,
  )
})

test('Perfil de voz solo por presentación o selección explícita', async () => {
  const actions = voiceActions(
    () => {},
    () => {},
    () => {},
  )
  const name = (id: string, nombre: string) => ({ id, name: 'perfil_voz', args: { nombre } })
  await actions.run(name('1', 'Ana'), '¿Quién soy?')
  assert.equal(actions.speaker, '')
  await actions.run(name('2', 'Ana'), 'Hola, soy Ana')
  assert.equal(actions.speaker, 'Ana')
  await actions.run(name('3', 'Carlos'), 'No soy Carlos')
  assert.equal(actions.speaker, 'Ana')
  await actions.run(name('4', 'Carlos'), 'Usa el perfil de Carlos')
  assert.equal(actions.speaker, 'Carlos')
  await actions.run(name('5', ''), 'Sal del perfil')
  assert.equal(actions.speaker, '')
  actions.close()
})
