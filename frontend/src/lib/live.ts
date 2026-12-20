import { voiceActions, type Proposal } from './voiceActions'
import { request, recordMessage } from './gemini'
export function live(
  model: string,
  ready: () => void,
  refresh: () => void,
  ended: (error?: string) => void,
  show: (p: Proposal | null) => void,
  select: (name: string) => void,
) {
  let socket: WebSocket | undefined, stream: MediaStream | undefined, ctx: AudioContext | undefined
  let stage = 'Audio del navegador'
  let stopped = false,
    next = 0,
    input = '',
    output = '',
    timer: number | undefined
  const playing = new Set<AudioBufferSourceNode>()
  const send = (payload: object) => {
    if (socket?.readyState === 1 && !stopped) socket.send(JSON.stringify(payload))
  }
  const actions = voiceActions(show, select, (text) =>
    send({
      realtimeInput: {
        text: 'Resultado de la decisión en pantalla. Comunícalo oralmente sin repetir la operación. ' + text,
      },
    }),
  )
  let tools = Promise.resolve()
  let turn = 0
  const resume = () => {
    if (!stopped && ctx && ctx.state !== 'running' && ctx.state !== 'closed' && !document.hidden)
      void ctx.resume().catch(() => stop('Toca Hablar para reactivar el audio.'))
  }
  document.addEventListener('visibilitychange', resume)
  document.addEventListener('pointerdown', resume)

  function flush() {
    turn++
    const user = input.trim(),
      assistant = output.trim()
    input = output = ''
    const writes = []
    if (user) writes.push(recordMessage('user', user, actions.speaker))
    if (assistant) writes.push(recordMessage('assistant', assistant))
    if (writes.length)
      void Promise.all(writes)
        .then(refresh)
        .catch(() => stop('Error al guardar la transcripción.'))
  }
  function interrupt() {
    for (const node of playing) node.stop()
    playing.clear()
    next = 0
  }
  function stop(error?: string) {
    if (stopped) return
    stopped = true
    actions.close()
    document.removeEventListener('visibilitychange', resume)
    document.removeEventListener('pointerdown', resume)
    clearTimeout(timer)
    window.removeEventListener('pagehide', closePage)
    stream?.getTracks().forEach((t) => t.stop())
    socket?.close()
    interrupt()
    void ctx?.close()
    flush()
    ended(error)
  }
  const closePage = () => stop()
  window.addEventListener('pagehide', closePage)
  function play(data: string) {
    const pcm = new Int16Array(Uint8Array.from(atob(data), (x) => x.charCodeAt(0)).buffer)
    const audio = ctx!.createBuffer(1, pcm.length, 24000)
    audio.copyToChannel(
      Float32Array.from(pcm, (x) => x / 32768),
      0,
    )
    const node = ctx!.createBufferSource()
    node.buffer = audio
    node.connect(ctx!.destination)
    playing.add(node)
    node.onended = () => playing.delete(node)
    next = Math.max(next, ctx!.currentTime)
    node.start(next)
    next += audio.duration
  }
  async function start() {
    if (!navigator.mediaDevices?.getUserMedia) throw Error('El micrófono requiere HTTPS o localhost.')
    // Resume during the user gesture. Safari may reject capture at a forced sample rate.
    const audio = (ctx = new AudioContext())
    if (!audio.audioWorklet || typeof AudioWorkletNode === 'undefined')
      throw Error('AudioWorklet no disponible. Abre la página HTTPS en Safari o Chrome actualizado.')
    await audio.resume()
    if (stopped) return
    stage = 'Permiso del micrófono'
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    })
    if (stopped) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    stream
      .getAudioTracks()
      .forEach((track) => track.addEventListener('ended', () => stop('Micrófono desconectado.'), { once: true }))
    const moduleUrl = new URL(import.meta.env.BASE_URL + 'mic.js?v=2', document.baseURI)
    stage = 'AudioWorklet · ' + moduleUrl.pathname
    await audio.audioWorklet.addModule(moduleUrl.href)
    if (audio.state !== 'running') await audio.resume()
    if (stopped) return
    stage = 'Captura del micrófono'
    const mic = new AudioWorkletNode(audio, 'microphone')
    mic.onprocessorerror = () => stop('AudioWorklet · Error al procesar el micrófono en mic.js.')
    const source = audio.createMediaStreamSource(stream)
    stage = 'Jarvis · POST /api/gemini'
    const token = await request({ kind: 'live', model })
    if (stopped) return
    if (typeof token?.name !== 'string' || !/^auth_tokens\/\S+$/.test(token.name))
      throw Error('Token efímero de Live ausente o inválido.')
    stage = 'WebSocket · apertura'
    const ws = (socket = new WebSocket(
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=' +
        encodeURIComponent(token.name),
    ))
    ws.binaryType = 'arraybuffer'
    timer = window.setTimeout(() => stop(stage + ' · Sin respuesta en 15 segundos.'), 15000)
    ws.onopen = () => {
      stage = 'Gemini Live · configuración de ' + model
      send({ setup: { model: 'models/' + model } })
    }
    // A connection error is followed by close. Preserve its code and never display the token URL.
    ws.onclose = ({ code }) => {
      const hint =
        code === 1008
          ? 'Comprueba permisos y token efímero.'
          : code === 1007
            ? 'Configuración Live rechazada.'
            : code === 1006
              ? 'Conexión interrumpida. Comprueba la red.'
              : 'Prueba otra sesión o modelo.'
      stop(stage + ' · WebSocket cerrado (' + code + '). ' + hint)
    }
    ws.onmessage = async (event) => {
      if (stopped) return
      try {
        const msg = JSON.parse(typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data))
        if (msg.setupComplete) {
          clearTimeout(timer)
          stage = 'AudioWorklet · inicio de captura'
          timer = window.setTimeout(
            () => stop('AudioWorklet · El micrófono no entregó audio en 8 segundos.'),
            8000,
          )
          mic.port.onmessage = ({ data }) => {
            clearTimeout(timer)
            stage = 'Gemini Live · ' + model
            if (ws.bufferedAmount < 64000)
              send({
                realtimeInput: {
                  audio: {
                    mimeType: 'audio/pcm;rate=16000',
                    data: btoa(String.fromCharCode(...new Uint8Array(data.buffer))),
                  },
                },
              })
          }
          source.connect(mic).connect(audio.destination)
          ready()
        }
        const c = msg.serverContent
        if (c) {
          if (c.interrupted) {
            interrupt()
            flush()
          }
          input += c.inputTranscription?.text || ''
          output += c.outputTranscription?.text || ''
          for (const p of c.modelTurn?.parts || [])
            if (p.inlineData?.data) {
              try {
                play(p.inlineData.data)
              } catch {
                return stop('Reproducción · No se pudo reproducir el audio de Gemini.')
              }
            }
          if (c.turnComplete) {
            actions.turnComplete()
            flush()
          }
        }
        for (const id of msg.toolCallCancellation?.ids || []) actions.cancel(id)
        if (msg.toolCall) {
          const requestTurn = turn
          const initialInput = input
          // Serialize writes only. Audio and cancellations continue while IndexedDB is busy.
          tools = tools
            .then(async () => {
              // Audio transcription is delivered independently from tool calls.
              // Allow late words in this turn, never borrow approval from the next one.
              if (
                !initialInput ||
                msg.toolCall.functionCalls.some((call: { name: string }) => call.name === 'resolver_voz')
              )
                await new Promise((resolve) => setTimeout(resolve, 250))
              const transcript = turn === requestTurn ? input : initialInput
              const responses = []
              for (const call of msg.toolCall.functionCalls) {
                try {
                  const response = await actions.run(call, transcript)
                  if (response) responses.push(response)
                } catch {
                  responses.push({
                    id: call.id,
                    name: call.name,
                    response: { error: 'No se pudo completar la operación. No la repitas.' },
                  })
                }
              }
              const functionResponses = responses.filter((r) => r.id && actions.valid(r.id))
              if (functionResponses.length) send({ toolResponse: { functionResponses } })
            })
            .catch(() => stop('No se pudo enviar el resultado a Gemini Live.'))
        }
        if (msg.error)
          stop(
            stage +
              ' · Gemini rechazó la sesión' +
              (Number.isInteger(msg.error.code) ? ' (' + msg.error.code + ')' : '') +
              '.',
          )
      } catch {
        stop(stage + ' · No se pudo procesar la respuesta de voz.')
      }
    }
  }
  void start().catch((error) => {
    let reason =
      error.name === 'NotAllowedError'
        ? 'Permite el acceso en los ajustes del navegador.'
        : error.name === 'NotFoundError'
          ? 'No se encontró un micrófono.'
          : error.name === 'NotReadableError'
            ? 'Micrófono ocupado o no disponible.'
            : error.message
    if (stage.startsWith('AudioWorklet'))
      reason = 'No se pudo cargar o iniciar mic.js. Comprueba la ruta y el tipo JavaScript.'
    if (stage.startsWith('WebSocket')) reason = 'No se pudo abrir la conexión segura con Google.'
    stop(stage + ' · ' + reason)
  })
  return () => stop()
}
