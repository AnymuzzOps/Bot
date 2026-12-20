import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react'
import { Download, Moon, Save, Upload, UserRound } from 'lucide-react'
import {textModels, liveModels} from '../../../worker/src/models'
import {enabled,hasAccessToken,setAccessToken,request} from '../lib/gemini'
import { api, apiData } from '../lib/api'
import type { Profile } from '../lib/types'
import { useToast } from '../context/ToastContext'
import { getChileTodayISO } from '../lib/dates'
import { useTheme } from '../context/ThemeContext'
import { Loading } from '../components/Loading'

export function SettingsPage() {
  const [form, setForm] = useState({ full_name: '', timezone: 'America/Santiago', currency: 'CLP' })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge')
  const [authorized,setAuthorized]=useState(hasAccessToken)
  const [checking,setChecking]=useState(false)
  const [checks,setChecks]=useState<string[]>([])
  const checkGemini=async()=>{
    setChecking(true)
    setChecks([])
    const textModel = localStorage.getItem('bot.text') || textModels[0]
    const liveModel = localStorage.getItem('bot.voice') || liveModels[0]
    const results = await Promise.allSettled([
      request({kind:'chat', model:textModel, contents:[{role:'user',parts:[{text:'Responde únicamente OK.'}]}]}).then(data=>{
        if (!data?.candidates?.[0]?.content?.parts?.some((part:{text?:string})=>part.text)) throw Error('Sin respuesta de texto.')
        return textModel+' respondió.'
      }),
      request({kind:'live',model:liveModel}).then(data=>{
        if (!data?.name?.startsWith('auth_tokens/')) throw Error('Falta el token efímero.')
        return liveModel+' emitió un token efímero.'
      }),
    ])
    setChecks(results.map((result,i)=>(i?'Live · ':'Texto · ')+(result.status==='fulfilled'?result.value:result.reason.message)))
    setAuthorized(hasAccessToken())
    setChecking(false)
  }
  const tokenField=useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const { showToast } = useToast()
  const { theme, toggleTheme } = useTheme()

  useEffect(() => {
    apiData<Profile>('/api/profile')
      .then((data) => {
        setForm({ full_name: data.full_name || '', timezone: 'America/Santiago', currency: data.currency })
      })
      .catch((caught) => showToast(caught instanceof Error ? caught.message : 'No fue posible cargar el perfil.', 'error'))
      .finally(() => setLoading(false))
  }, [showToast])

  const save = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true)
    try {
      await apiData<Profile>('/api/profile', { method: 'PATCH', body: { ...form, timezone: 'America/Santiago' } })
      showToast('Perfil actualizado.')
    } catch (caught) { showToast(caught instanceof Error ? caught.message : 'No fue posible guardar.', 'error') }
    finally { setSaving(false) }
  }

  const exportBackup = async () => {
    try {
      const payload = await api<Record<string, unknown>>('/api/export')
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `asistente-respaldo-${getChileTodayISO()}.json`
      anchor.click()
      URL.revokeObjectURL(url)
      showToast('Respaldo exportado.')
    } catch (caught) { showToast(caught instanceof Error ? caught.message : 'No fue posible exportar.', 'error') }
  }

  const importBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text())
      if (importMode === "replace" && !confirm("¿Reemplazar todo el perfil, historial y datos locales con esta copia?")) return
      const data = parsed.data || parsed
      await api('/api/import', { method: 'POST', body: { mode: importMode, data } })
      const profile = await apiData<Profile>('/api/profile')
      setForm({ full_name: profile.full_name || '', timezone: profile.timezone, currency: profile.currency })
      showToast('Respaldo importado.')
    } catch (caught) { showToast(caught instanceof Error ? caught.message : 'El archivo no es un respaldo válido.', 'error') }
    finally { event.target.value = '' }
  }

  if (loading) return <Loading />

  return (
    <div className="page-stack settings-layout">
      <section className="page-heading"><div><span className="eyebrow">Cuenta</span><h2>Configuración</h2><p>Personaliza tu perfil, apariencia y respaldos.</p></div></section>

      <section className="settings-grid">
        <article className="panel-card">
          <div className="settings-section-title"><UserRound size={21} /><div><h3>Perfil</h3><p>Datos usados para personalizar el asistente.</p></div></div>
          <form className="form-grid" onSubmit={save}>
            <label className="field full-span"><span>Nombre</span><input value={form.full_name} onChange={(event) => setForm({ ...form, full_name: event.target.value })} /></label>
            <label className="field full-span"><span>Almacenamiento</span><input value="Local en este navegador" disabled /></label>
            <label className="field"><span>Zona horaria</span><select value="America/Santiago" disabled><option value="America/Santiago">Chile continental (America/Santiago)</option></select></label>
            <label className="field"><span>Moneda</span><select value={form.currency} onChange={(event) => setForm({ ...form, currency: event.target.value })}><option value="CLP">CLP</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="ARS">ARS</option><option value="BRL">BRL</option></select></label>
            <div className="form-actions full-span"><button className="button primary" disabled={saving}><Save size={17} /> {saving ? 'Guardando…' : 'Guardar perfil'}</button></div>
          </form>
        </article>

        <article className="panel-card">
          <div className="settings-section-title"><Moon size={21} /><div><h3>Apariencia</h3><p>Alterna entre modo claro y oscuro.</p></div></div>
          <div className="setting-row"><div><strong>Tema actual</strong><p>{theme === 'dark' ? 'Modo oscuro' : 'Modo claro'}</p></div><button className="button ghost" onClick={toggleTheme}>Cambiar tema</button></div>
        </article>

        {enabled && <article className="panel-card full-settings-card">
          <h3>Acceso privado a Jarvis</h3>
          <p>La IA requiere un token de acceso. Se conserva solo hasta recargar. Nunca introduzcas la clave de Google.</p>
          <form className="backup-actions" onSubmit={event=>{
            event.preventDefault()
            try {
              setChecks([])
              setAccessToken(authorized?'':tokenField.current!.value.trim())
              setAuthorized(hasAccessToken())
              showToast(authorized?'Token retirado.':'Token en memoria. Se validará al usar la IA.')
            } catch(error){showToast((error as Error).message,'error')}
            finally { if(tokenField.current)tokenField.current.value='' }
          }}>
            {!authorized && <input aria-label="Token de Jarvis" ref={tokenField} type="password" autoComplete="off" required minLength={32}/>}
            <button disabled={checking} className="button ghost">{authorized?'Retirar token':'Usar token'}</button>
            {authorized && <button type="button" className="button ghost" disabled={checking} onClick={checkGemini}>{checking?'Probando…':'Probar conexión con Gemini'}</button>}
          </form>
          {authorized && <p>La prueba consume una consulta de texto y un token Live. No abre el micrófono ni envía tu historial.</p>}
          <div role="status">{checks.map(line=><p key={line}>{line}</p>)}</div>
        </article>}
        <article className="panel-card full-settings-card">
          <div className="settings-section-title"><Download size={21} /><div><h3>Respaldo de datos</h3><p>Exporta todo en JSON o recupera una copia anterior.</p></div></div>
          <div className="backup-actions">
            <button className="button primary" onClick={() => void exportBackup()}><Download size={18} /> Exportar JSON</button>
            <div className="import-control"><select value={importMode} onChange={(event) => setImportMode(event.target.value as typeof importMode)}><option value="merge">Combinar con datos actuales</option><option value="replace">Reemplazar datos actuales</option></select><button className="button ghost" onClick={() => fileRef.current?.click()}><Upload size={18} /> Importar respaldo</button><input ref={fileRef} type="file" accept="application/json" hidden onChange={(event) => void importBackup(event)} /></div>
          </div>
          {importMode === 'replace' && <div className="form-alert error">Reemplazar sustituye todos los datos locales, incluidos perfil, turnos, suscripciones e historial.</div>}
        </article>
      </section>
    </div>
  )
}
