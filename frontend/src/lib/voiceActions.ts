import { execute, type Call } from './gemini'

export type Proposal = { summary: string; decide: (approve: boolean) => void }
export type Change = {
  section: string
  action: string
  summary: string
  body?: Record<string, unknown>
  apply: () => Promise<unknown>
}
const normalize = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

function explicitCreation(change: Change, transcript: string) {
  const text = normalize(transcript)
  const { section, action, body } = change
  if (action !== 'crear' || !body || !['tasks', 'shopping', 'inventory', 'memories', 'calendar'].includes(section))
    return false
  if (!text || /\b(no|nunca|tampoco|ejemplo|quizas|cancelar|cancela|si acaso|olvida|espera)\b/.test(text))
    return false
  if (
    /\b(clave|contrasena|tarjeta|pin|token|cuenta bancaria|salud|diagnostico|direccion|cedula|pasaporte|secreto|banco|tarjeta de credito|medicamento|correo|telefono)\b|\d{6,}/.test(
      text + ' ' + normalize(Object.values(body).join(' ')),
    )
  )
    return false
  if (
    !/^(?:(?:jarvis|oye|por favor|puedes|quiero que|me) )*(?:crea(?:r|me|s)?|agrega(?:r|me|s)?|anade(?:me|s)?|anadir|anota(?:r|me|s)?|guarda(?:r|me|s)?|recuerda(?:me|s)?|recordar|apunta(?:r|me|s)?|pon(?:me)?|registra(?:r|me)?|programa(?:r|me)?|incluye|necesito)\b/.test(
      text,
    )
  )
    return false
  const label = normalize(String(body.title || body.name || body.value || body.label || ''))
  return !!label && (' ' + text + ' ').includes(' ' + label + ' ')
}

export function voiceActions(
  show: (proposal: Proposal | null) => void,
  select: (name: string) => void,
  announce: (text: string) => void,
) {
  let pending: { id: string; change: Change; active: () => boolean; asked: boolean } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  let speaker = ''
  const seen = new Set<string>()
  const cancelled = new Set<string>()

  function clear() {
    clearTimeout(timer)
    pending = undefined
    show(null)
  }
  async function decide(approve: boolean) {
    const item = pending
    if (!item || !item.active()) return { error: 'No hay ninguna acción pendiente.' }
    clear()
    if (!approve) return { mensaje: 'Acción cancelada. No se hicieron cambios.' }
    try {
      await item.change.apply()
      return { mensaje: 'Acción realizada. ' + item.change.summary }
    } catch {
      return { error: 'No se pudo realizar el cambio. Comprueba el registro antes de intentarlo de nuevo.' }
    }
  }
  async function run(call: Call, transcript: string) {
    const { id, name, args } = call
    if (!id || seen.has(id) || closed || cancelled.has(id)) return
    seen.add(id)
    const active = () => !closed && !cancelled.has(id)
    const reply = (response: object) => ({ id, name, response })
    const spoken = normalize(transcript)
    if (name === 'resolver_voz') {
      if (!pending?.asked) return reply({ error: 'No hay una pregunta de confirmación terminada.' })
      if (args?.aceptar === false || /^(no|cancela|cancelar|no confirmo|cancelalo)\b/.test(spoken))
        return reply(await decide(false))
      if (args?.aceptar !== true || !/^(jarvis )?(si |si lo |lo )?confirmo( por favor)?$/.test(spoken))
        return reply({ pendiente: pending.change.summary, mensaje: 'Necesito oír «confirmo» o «cancela».' })
      return reply(await decide(true))
    }
    if (name === 'perfil_voz') {
      const label = typeof args?.nombre === 'string' ? args.nombre.trim() : undefined
      const intro = spoken.match(
        /^(?:(?:hola|jarvis|oye|por favor) )*(?:soy|me llamo|llamame|habla|(?:usa|cambia a|cambiar a|selecciona|activa) (?:el |al )?perfil(?: de)?) (.+)$/,
      )
      const named =
        label &&
        /^[\p{L}][\p{L} .'-]*$/u.test(label) &&
        intro &&
        (' ' + intro[1] + ' ').startsWith(' ' + normalize(label) + ' ')
      const exit =
        label === '' && /^(jarvis )?(sal|salir|quita|sin|olvida|desactiva) (del |el |mi )?perfil/.test(spoken)
      if (label === undefined || label.length > 60 || (!named && !exit))
        return reply({ error: 'Pregunta qué nombre quiere usar. No deduzcas quién habla.' })
      if (pending) clear()
      speaker = label
      select(label)
      return reply({ mensaje: label ? 'Perfil elegido para esta sesión: ' + label : 'Sesión sin nombre.' })
    }
    const result = await execute(call, active, async (change) => {
      if (pending)
        return {
          pendiente: pending.change.summary,
          mensaje: 'Resuelve primero la propuesta anterior. No se ejecutó otra acción.',
        }
      if (explicitCreation(change, transcript)) {
        await change.apply()
        return { mensaje: 'Acción realizada. ' + change.summary }
      }
      const item = (pending = { id, change, active, asked: false })
      show({
        summary: change.summary,
        decide: (approve) => {
          if (pending !== item) return
          void decide(approve).then((result) => {
            if (active()) announce(result.mensaje || result.error!)
          })
        },
      })
      timer = setTimeout(() => {
        if (pending !== item) return
        clear()
        if (active()) announce('La solicitud caducó sin realizar cambios.')
      }, 60000)
      return { pendiente: change.summary, mensaje: 'Pide confirmación verbal y espera la respuesta.' }
    })
    if (active()) return result
  }
  return {
    run,
    get speaker() {
      return speaker
    },
    turnComplete() {
      if (pending) pending.asked = true
    },
    cancel(id: string) {
      cancelled.add(id)
      if (pending?.id === id) clear()
    },
    valid(id: string) {
      return !closed && !cancelled.has(id)
    },
    close() {
      closed = true
      clear()
    },
  }
}
