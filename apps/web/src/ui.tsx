import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { localApi } from './local.ts'
import { has, type Key, t } from './text.ts'

/** True in the browser edition, which has no server */
export const LOCAL = import.meta.env.MODE === 'pages'
export const asset = (f: string) => import.meta.env.BASE_URL + f

export const errorText = (e: unknown) => { const k = 'e.' + (e instanceof Error ? e.message : ''); return t(has(k) ? k : 'e.other') }

export async function api<R = unknown>(method: string, url: string, body?: object): Promise<R> {
  if (LOCAL) return localApi(method, url, body) as Promise<R>
  const res = await fetch(url.startsWith('/api') ? url : '/api/v1' + url, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }).catch(() => { throw new Error('network') })
  const data = await res.json().catch(() => ({}))
  if (res.status === 401 && data.error === 'signed_out') dispatchEvent(new Event('signed-out'))
  if (!res.ok) throw new Error(data.error)
  return data
}
export async function apiText(url: string): Promise<string> {
  const res = await fetch('/api/v1' + url).catch(() => { throw new Error('network') })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error)
  return res.text()
}
export function useLoad<R>(url: string) {
  const [state, set] = useState<{ data?: R; error?: unknown }>({})
  const load = useCallback(() => { set(s => ({ data: s.data })); return api<R>('GET', url).then(data => set({ data }), error => set({ error })) }, [url])
  useEffect(() => { load() }, [load])
  return { ...state, load }
}
export const Loaded = <R,>({ s, children }: { s: ReturnType<typeof useLoad<R>>; children: (d: R) => ReactNode }) =>
  s.error ? <div className="err" role="alert">{errorText(s.error)} <button className="btn" onClick={s.load}>{t('retry')}</button></div> : s.data ? <>{children(s.data)}</> : <p role="status">{t('loading')}</p>

export const Field = ({ label, hint, children }: { label: Key; hint?: Key; children: ReactNode }) => <label className="f"><span>{t(label)}</span>{children}{hint && <small>{t(hint)}</small>}</label>
export const Options = ({ list, prefix }: { list: readonly string[]; prefix: string }) => list.map(x => <option key={x} value={x}>{t(prefix + x)}</option>)
export const Head = ({ title, children }: { title: Key; children?: ReactNode }) => <div className="head"><h1>{t(title)}</h1>{children}</div>

/** A form that shows progress and errors, and cannot be sent twice. */
export function Form({ onSend, submit, children, extra }: { onSend: (d: Record<string, string>) => Promise<unknown>; submit: Key; children: ReactNode; extra?: ReactNode }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>()
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError(undefined)
    try { await onSend(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) } catch (x) { setError(x) } finally { setBusy(false) }
  }
  return <form onSubmit={send}>{error !== undefined && <p className="err" role="alert">{errorText(error)}</p>}{children}<div className="row"><button className="btn main" disabled={busy}>{t(submit)}</button>{extra}</div></form>
}
/** Deleted things of one kind, each with a button that brings it back */
export function Bin({ list, item, onBack }: { list: string; item: string; onBack: () => void }) {
  const s = useLoad<{ id: string; name: string }[]>(list + '?deleted=1'), [error, setError] = useState<unknown>()
  return !s.data?.length ? null : <details><summary>{t('deleted')} ({s.data.length})</summary>{error !== undefined && <p className="err" role="alert">{errorText(error)}</p>}<ul className="notices">{s.data.map(x => <li key={x.id} className="acts"><b>{x.name}</b><button className="btn" aria-label={`${t('bringBack')} ${x.name}`} onClick={() => api('POST', `${item}/${x.id}/removed`, { removed: false }).then(() => { setError(undefined); onBack(); return s.load() }, setError)}>{t('bringBack')}</button></li>)}</ul></details>
}
/** Asks, then hides the item. It stays in the deleted list. */
export const remove = async (item: string, id: string, name: string) => { if (!confirm(`${t('deleteAsk')} ${name}`)) return false; await api('POST', `${item}/${id}/removed`, { removed: true }); return true }
export function Dialog({ title, onClose, children }: { title: Key; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} onClose={onClose} aria-label={t(title)}><h2>{t(title)}</h2>{children}</dialog>
}
export const Cancel = ({ onClick }: { onClick: () => void }) => <button type="button" className="btn" onClick={onClick}>{t('cancel')}</button>
