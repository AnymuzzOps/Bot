import { z } from 'zod'
import { schemas, profileUpdateSchema } from './schemas'
import { chileDaysUntil, getChileTodayISO } from './dates'
import { monthlyEquivalent, nextMonthlyBillingDate } from './recurring'

type Section = keyof typeof schemas
type Row = { id: string; created_at: string; updated_at: string } & Record<string, any>
type State = { version: 1; profile: z.infer<typeof profileUpdateSchema>; tables: Record<Section, Row[]> }
const sections = Object.keys(schemas) as Section[]
const initial = (): State => ({
  version: 1,
  profile: { full_name: 'Mi perfil', timezone: 'America/Santiago', currency: 'CLP', preferences: {} },
  tables: Object.fromEntries(sections.map((k) => [k, [] as Row[]])) as State['tables'],
})
let connection: Promise<IDBDatabase> | undefined
function database() {
  return (connection ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('bot-local', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('data')
    req.onerror = () => {
      connection = undefined
      reject(req.error)
    }
    req.onsuccess = () => resolve(req.result)
  }))
}
// Read and write in one transaction so concurrent tabs cannot overwrite unrelated changes.
async function transaction(write: boolean, fn: (state: State, store: IDBObjectStore) => unknown) {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('data', write ? 'readwrite' : 'readonly')
    const store = tx.objectStore('data')
    const request = store.get('state')
    let result: unknown
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(tx.error ?? new Error('No se pudieron guardar los datos.'))
    request.onsuccess = () => {
      try {
        const state: State = request.result ?? initial()
        result = fn(state, store)
        if (write) store.put(state, 'state')
      } catch (e) {
        tx.abort()
        reject(e instanceof z.ZodError ? new Error('Datos inválidos: ' + e.issues[0].path.join('.')) : e)
      }
    }
  })
}
const meta = z.object({ id: z.uuid(), created_at: z.iso.datetime(), updated_at: z.iso.datetime() })
function validate(section: Section, raw: Record<string, unknown>): Row {
  const data = schemas[section].parse(raw)
  if ('shift_type' in data) {
    data.is_day_off = data.shift_type === 'day_off'
  }
  if ('shift_type' in data && data.is_day_off) {
    data.start_time = data.end_time = null
  }
  if ('start_time' in data && data.start_time && data.end_time && data.start_time >= data.end_time)
    throw Error('Horario inválido.')
  return { ...data, ...meta.parse(raw) }
}
// The previous export did not contain shifts or recurring expenses.
function normalizeBackup(data: any): State {
  if (!data?.shopping_items || data.tables) return data
  const base = initial()
  base.profile = { ...base.profile, ...data.profile }
  for (const section of sections) {
    if (section === 'calendar' || section === 'recurring-expenses') continue
    const rows = data[section === 'shopping' ? 'shopping_items' : section]
    if (!Array.isArray(rows)) throw Error('Copia anterior incompleta.')
    base.tables[section] = rows.map((row) => ({
      ...row,
      created_at: new Date(row.created_at).toISOString(),
      updated_at: new Date(row.updated_at || row.created_at).toISOString(),
    }))
  }
  return base
}
function restore(state: State, backup: State, replace: boolean) {
  if (backup?.version !== 1 || !backup.tables) throw Error('Formato de respaldo incompatible.')
  const profile = profileUpdateSchema.required().parse(backup.profile)
  if (replace) state.profile = profile
  for (const key of sections) {
    const rows = backup.tables[key]
    if (!Array.isArray(rows)) throw Error('Respaldo incompleto.')
    const records = new Map((replace ? [] : state.tables[key]).map((row) => [row.id, row]))
    for (const raw of rows) {
      const row = validate(key, raw)
      if (!records.has(row.id)) records.set(row.id, row)
      else if (replace) throw Error('ID duplicado.')
    }
    state.tables[key] = [...records.values()]
  }
}
function read(state: State, key: string, sub: string, params: URLSearchParams) {
  const { profile, tables: t } = state
  const today = getChileTodayISO()
  const month = params.get('month') || today.slice(0, 7)
  const member = { id: 'local', name: profile.full_name || 'Yo', avatar: null, slug: 'local' }
  if (key === 'household') return { member, household: { id: 'local', name: 'Mi hogar' } }
  if (key === 'profile') return profile
  if (key === 'export') return state
  if (key === 'calendar') return t.calendar.filter((x) => !params.has('month') || x.shift_date.startsWith(month))
  if (key === 'search') {
    const types = {
      tasks: 'task',
      shopping: 'shopping',
      inventory: 'inventory',
      finances: 'finance',
      memories: 'memory',
    }
    return Object.entries(types)
      .flatMap(([k, type]) =>
        t[k as Section].map((item) => ({
          type,
          item,
          title: item.title || item.name || item.key || item.description || item.category,
          subtitle: item.value || item.description || item.category || item.due_date || '',
        })),
      )
      .filter((x) => (x.title + ' ' + x.subtitle).toLowerCase().includes((params.get('q') || '').toLowerCase()))
      .slice(0, 30)
  }
  const recurring = t['recurring-expenses']
    .map((x) => ({
      ...x,
      monthly_equivalent: monthlyEquivalent({ amount: x.amount, frequency: x.frequency }),
      next_billing_date: x.next_billing_date || (x.billing_day ? nextMonthlyBillingDate(x.billing_day) : null),
    }))
    .sort((a, b) => (a.next_billing_date || 'z').localeCompare(b.next_billing_date || 'z'))
  if (key === 'recurring-expenses') return recurring
  if (key === 'dashboard' || key === 'finances') {
    const active = recurring.filter((x: Row) => x.is_active)
    const projected_recurring = active.reduce((n, x) => n + x.monthly_equivalent, 0)
    const items = t.finances.filter((x) => x.transaction_date.startsWith(month))
    if (key === 'finances' && !sub) return params.has('month') ? items : t.finances
    let income = 0,
      expense = 0
    const by_category: Record<string, number> = Object.create(null)
    for (const x of items)
      if (x.type === 'income') income += x.amount
      else {
        expense += x.amount
        by_category[x.category] = (by_category[x.category] || 0) + x.amount
      }
    const balance = income - expense
    const finances = {
      income,
      expense,
      month,
      by_category,
      balance,
      current_balance: t.finances.reduce((sum, x) => sum + (x.type === 'income' ? x.amount : -x.amount), 0),
      projected_recurring,
      projected_balance: balance - projected_recurring,
    }
    if (sub === 'summary') return finances
    return {
      profile,
      finances,
      pending_tasks: t.tasks.filter((x) => x.status === 'pending'),
      pending_shopping: t.shopping.filter((x) => !x.purchased),
      expiring_inventory: t.inventory.filter((x) => x.expiration_date && chileDaysUntil(x.expiration_date) <= 7),
      recent_activity: t.conversations.slice(-5).reverse(),
      recurring_expenses: {
        active_count: active.length,
        monthly_estimate: projected_recurring,
        next: active.find((x) => x.next_billing_date) || null,
      },
    }
  }
  if (Object.hasOwn(schemas, key)) return t[key as Section]
  throw Error('Sección inválida.')
}
type Options = { method?: string; body?: any; expectedUpdate?: string }
export async function apiData<T>(
  path: string,
  { method = 'GET', body, expectedUpdate }: Options = {},
): Promise<T> {
  const url = new URL(path, 'https://local')
  const [, , key, id] = url.pathname.split('/')
  const result = await transaction(method !== 'GET', (state, store) => {
    if (method === 'GET') return read(state, key, id, url.searchParams)
    if (key === 'import') {
      if (body.mode === 'replace') store.clear()
      return restore(state, normalizeBackup(body.data), body.mode === 'replace')
    }
    if (key === 'memories' && id) store.delete('embedding-2:' + id)
    if (key === 'profile' && method === 'PATCH')
      return (state.profile = profileUpdateSchema.parse({ ...state.profile, ...body }))
    if (!Object.hasOwn(schemas, key)) throw Error('Sección desconocida.')
    const section = key as Section
    const rows = state.tables[section]
    if (section === 'conversations' && method === 'DELETE' && !id) return rows.splice(0)
    const index = rows.findIndex((r) => r.id === id)
    if (method !== 'POST' && index < 0) throw Error('Registro inexistente.')
    if (expectedUpdate && rows[index]?.updated_at !== expectedUpdate)
      throw Error('El registro cambió. Consulta su estado antes de continuar.')
    if (method === 'DELETE') return rows.splice(index, 1)[0]
    const now = new Date().toISOString()
    const old = method === 'PATCH' ? rows[index] : null
    const row = validate(section, {
      transaction_date: getChileTodayISO(),
      ...old,
      ...body,
      id: old?.id ?? crypto.randomUUID(),
      created_at: old?.created_at ?? now,
      updated_at: now,
    })
    if (old) rows[index] = row
    else if (section === 'conversations') rows.push(row)
    else rows.unshift(row)
    return row
  })
  if (method !== 'GET' && (key === 'profile' || key === 'import') && typeof window !== 'undefined')
    window.dispatchEvent(new Event('bot-profile'))
  return result as T
}
export async function api<T>(path: string, options?: Options): Promise<T> {
  return { data: await apiData(path, options) } as T
}

// Vectors are derived data. Keep them out of JSON backups and tool results.
export async function vectorCache(id: string, source: string, values?: number[]) {
  const db = await database()
  return new Promise<number[] | undefined>((resolve, reject) => {
    const tx = db.transaction('data', values ? 'readwrite' : 'readonly')
    const store = tx.objectStore('data')
    const key = 'embedding-2:' + id
    const req = values ? store.put({ source, values }, key) : store.get(key)
    tx.oncomplete = () => resolve(req.result?.source === source ? req.result.values : undefined)
    tx.onabort = () => reject(tx.error)
  })
}
