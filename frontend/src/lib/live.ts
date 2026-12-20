import { request, recordMessage, execute } from './gemini'
export function live(model: string, ready: () => void, refresh: () => void, ended: (error?: string) => void) {
  let socket: WebSocket | undefined, stream: MediaStream | undefined, ctx: AudioContext | undefined
  let stopped = false,
    next = 0,
    input = '',
    output = '',
    timer: number | undefined
  const playing = new Set<AudioBufferSourceNode>()
  const cancelled = new Set<string>()
  function flush() {
    const user = input.trim(),
      assistant = output.trim()
    input = output = ''
    const writes = []
    if (user) writes.push(recordMessage('user', user))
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
    const audio = (ctx = new AudioContext({ sampleRate: 16000 }))
    await audio.resume()
    if (stopped) return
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
    await audio.audioWorklet.addModule(new URL(import.meta.env.BASE_URL + 'mic.js', document.baseURI))
    if (stopped) return
    const mic = new AudioWorkletNode(audio, 'microphone')
    const source = audio.createMediaStreamSource(stream)
    const token = await request({ kind: 'live', model })
    if (stopped) return
    const ws = (socket = new WebSocket(
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=' +
        encodeURIComponent(token.name),
    ))
    ws.binaryType = 'arraybuffer'
    const send = (payload: object) => {
      if (ws.readyState === 1 && !stopped) ws.send(JSON.stringify(payload))
    }
    timer = window.setTimeout(() => stop('Live no respondió.'), 15000)
    ws.onopen = () => send({ setup: { model: 'models/' + model } })
    ws.onclose = () => stop('Live desconectado. Prueba otro modelo o usa texto.')
    ws.onerror = () => stop('Error de conexión Live.')
    ws.onmessage = async (event) => {
      if (stopped) return
      try {
        const msg = JSON.parse(typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data))
        if (msg.setupComplete) {
          clearTimeout(timer)
          mic.port.onmessage = ({ data }) => {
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
          for (const p of c.modelTurn?.parts || []) if (p.inlineData?.data) play(p.inlineData.data)
          if (c.turnComplete) flush()
        }
        for (const id of msg.toolCallCancellation?.ids || []) cancelled.add(id)
        if (msg.toolCall) {
          const functionResponses = []
          for (const call of msg.toolCall.functionCalls) {
            const active = () => !stopped && !cancelled.has(call.id)
            const result = await execute(call, active)
            if (active()) functionResponses.push(result)
          }
          if (functionResponses.length) send({ toolResponse: { functionResponses } })
        }
        if (msg.error) stop('Gemini Live rechazó la sesión.')
      } catch {
        stop('No se pudo procesar la respuesta de voz.')
      }
    }
  }
  void start().catch((e) => stop(e.name === 'NotAllowedError' ? 'Permite el acceso al micrófono.' : e.message))
  return () => stop()
}
