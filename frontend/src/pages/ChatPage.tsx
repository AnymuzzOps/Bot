import { FormEvent, useEffect, useRef, useState } from 'react'
import { Modal } from '../components/Modal'
import type { Proposal } from '../lib/voiceActions'
import { live } from '../lib/live'
import { chat, enabled, hasAccessToken } from '../lib/gemini'
import { textModels, liveModels } from '../../../worker/src/models'
import { Mic, Square, Bot, Send, Sparkles, Trash2, UserRound } from 'lucide-react'
import { api, apiData } from '../lib/api'
import type { Conversation } from '../lib/types'
import { formatDate } from '../lib/format'
import { useToast } from '../context/ToastContext'
import { useHousehold } from '../context/HouseholdContext'
import { Loading } from '../components/Loading'

const suggestions = [
  'Agrega estudiar inglés mañana a las 18:00.',
  'Necesito 3 litros de leche en la lista de compras.',
  'Gasté 25.000 en supermercado hoy.',
  '¿Qué alimentos vencen pronto?',
]

export function ChatPage() {
  const [messages, setMessages] = useState<Conversation[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const { showToast } = useToast()
  const { member: householdMember } = useHousehold()

  const [model, setModel] = useState(localStorage.getItem('bot.text') || textModels[0])
  const [voice, setVoice] = useState(localStorage.getItem('bot.voice') || liveModels[0])
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [speaker, setSpeaker] = useState('')
  const [voiceError, setVoiceError] = useState('')
  const [status, setStatus] = useState('')
  const stop = useRef<(() => void) | null>(null)
  const active = useRef(true)
  const toggle = () => {
    if (stop.current) return stop.current()
    if (!hasAccessToken())
      return showToast('Jarvis requiere un token válido. Introdúcelo en Configuración.', 'error')
    setVoiceError('')
    setStatus('Conectando…')
    stop.current = live(
      voice,
      () => setStatus('Escuchando'),
      () => void load(),
      (error) => {
        setSpeaker('')
        stop.current = null
        setStatus('')
        if (error) setVoiceError(error)
      },
      setProposal,
      setSpeaker,
    )
  }

  const load = async () => {
    try {
      setMessages(await apiData<Conversation[]>('/api/conversations?limit=100'))
    } catch {
      showToast('No se pudo abrir el historial.', 'error')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    active.current = true
    void load()
    return () => {
      active.current = false
      stop.current?.()
    }
  }, [])
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, sending])

  const send = async (event?: FormEvent, preset?: string) => {
    event?.preventDefault()
    const content = (preset ?? input).trim()
    if (!content || sending || status || !enabled) return

    const chatAuthor = householdMember ? { ...householdMember, avatar: householdMember.avatar || null } : null

    const optimistic: Conversation = {
      id: `temp-${Date.now()}`,
      role: 'user',
      content,
      created_at: new Date().toISOString(),
      created_by_member_id: chatAuthor?.id || null,
      created_by_member: chatAuthor,
    }
    setMessages((current) => [...current, optimistic])
    setInput('')
    setSending(true)

    try {
      await chat(content, model, showToast, () => active.current)
      await load()
    } catch (caught) {
      await load()
      setInput(content)
      showToast(caught instanceof Error ? caught.message : 'No fue posible enviar el mensaje.', 'error')
    } finally {
      setSending(false)
    }
  }

  const clear = async () => {
    if (!window.confirm('¿Eliminar todo el historial de conversación?')) return
    await api('/api/conversations', { method: 'DELETE' })
    setMessages([])
    showToast('Historial eliminado.')
  }

  if (loading) return <Loading label="Cargando conversación…" />

  return (
    <div className="chat-layout">
      <section className="chat-card">
        <div className="chat-toolbar">
          {enabled ? (
            <>
              <select
                aria-label="Modelo de texto"
                disabled={!!status || sending}
                value={model}
                onChange={(e) => {
                  setModel(e.target.value)
                  localStorage.setItem('bot.text', e.target.value)
                }}
              >
                {textModels.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
              <select
                aria-label="Modelo de voz"
                disabled={!!status}
                value={voice}
                onChange={(e) => {
                  setVoice(e.target.value)
                  localStorage.setItem('bot.voice', e.target.value)
                }}
              >
                {liveModels.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
              <button className="button ghost" onClick={toggle} disabled={sending}>
                {status ? (
                  <>
                    <Square size={16} />
                    {status} · Detener
                  </>
                ) : (
                  <>
                    <Mic size={16} />
                    Hablar
                  </>
                )}
              </button>
            </>
          ) : (
            <strong>Modo local · Historial</strong>
          )}
          {status && (
            <p>{speaker ? 'Perfil de voz · ' + speaker : 'Puedes decir «Soy…» para elegir un perfil.'}</p>
          )}
          {voiceError && (
            <p role="alert" style={{ flexBasis: '100%' }}>
              {voiceError}
            </p>
          )}
          <button className="button ghost" disabled={!!status || sending} onClick={clear}>
            <Trash2 size={17} /> Limpiar
          </button>
        </div>

        <div className="chat-messages">
          {!messages.length && enabled && (
            <div className="chat-empty">
              <div className="assistant-orb">
                <Sparkles size={30} />
              </div>
              <h2>¿En qué te ayudo hoy?</h2>
              <p>
                Gemini recibe los mensajes, recuerdos y datos consultados. Al pulsar Hablar se comparte el audio
                hasta que detengas la sesión.
              </p>
              <div className="suggestion-grid">
                {suggestions.map((suggestion) => (
                  <button key={suggestion} onClick={() => void send(undefined, suggestion)}>
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!enabled && <p>La IA está desactivada. Puedes gestionar tus datos en las demás secciones.</p>}
          {messages.map((message) => (
            <article className={`message ${message.role}`} key={message.id}>
              <div className="message-avatar">
                {message.role === 'assistant' ? <Bot size={19} /> : <UserRound size={19} />}
              </div>
              <div className="message-bubble">
                {typeof message.metadata?.speaker === 'string' && (
                  <span className="message-author">{message.metadata.speaker}</span>
                )}
                {message.created_by_member && (
                  <span className="message-author">{message.created_by_member.name}</span>
                )}
                <p>{message.content}</p>
                <time>{formatDate(message.created_at, true)}</time>
              </div>
            </article>
          ))}

          {sending && (
            <article className="message assistant">
              <div className="message-avatar">
                <Bot size={19} />
              </div>
              <div className="message-bubble typing">
                <span />
                <span />
                <span />
              </div>
            </article>
          )}
          <div ref={bottomRef} />
        </div>

        <form className="chat-composer" onSubmit={(event) => void send(event)}>
          <textarea
            disabled={!enabled || !!status}
            maxLength={8000}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                void send()
              }
            }}
            placeholder="Escribe una pregunta o instrucción…"
            rows={1}
          />
          <button
            className="send-button"
            disabled={!enabled || !!status || !input.trim() || sending}
            aria-label="Enviar"
          >
            <Send size={20} />
          </button>
        </form>
      </section>
      <Modal
        open={!!proposal}
        title="¿Confirmas esta acción?"
        size="small"
        onClose={() => proposal?.decide(false)}
      >
        <p>{proposal?.summary}</p>
        <p>Di «confirmo» o «cancela». Jarvis sigue escuchando.</p>
        <div className="form-actions">
          <button className="button ghost" onClick={() => stop.current?.()}>
            Detener voz
          </button>
          <button className="button ghost" onClick={() => proposal?.decide(false)}>
            Cancelar
          </button>
          <button className="button primary" onClick={() => proposal?.decide(true)}>
            Confirmar
          </button>
        </div>
      </Modal>
    </div>
  )
}
