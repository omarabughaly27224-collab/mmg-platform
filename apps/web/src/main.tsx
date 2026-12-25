import { type FormEvent, type ReactNode, StrictMode, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { type AuditEntry, FEATURES, PERMISSIONS, type Permission, type Project, type Role, STAGES, STATUSES, TYPES, type User } from '@mmg/schema'
import './style.css'
import { has, type Key, lang, setLang, t } from './text.ts'

type Me = { id: string; name: string; email: string; role: string; permissions: Permission[] }
const roleName = (n: string) => lang === 'ar' ? ({ 'System Administrator': 'مدير النظام', 'Executive Management': 'الإدارة العليا', 'Project Manager': 'مدير مشروعات', Architect: 'مهندس معماري', 'Financial Analyst': 'محلل مالي', Reviewer: 'مراجع', 'Read-Only User': 'مستخدم للاطلاع فقط' } as Record<string, string>)[n] ?? n : n
const errorText = (e: unknown) => { const k = 'e.' + (e instanceof Error ? e.message : ''); return t(has(k) ? k : 'e.other') }

async function api<R = unknown>(method: string, url: string, body?: object): Promise<R> {
  const res = await fetch(url.startsWith('/api') ? url : '/api/v1' + url, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }).catch(() => { throw new Error('network') })
  const data = await res.json().catch(() => ({}))
  if (res.status === 401 && data.error === 'signed_out') dispatchEvent(new Event('signed-out'))
  if (!res.ok) throw new Error(data.error)
  return data
}
function useLoad<R>(url: string) {
  const [state, set] = useState<{ data?: R; error?: unknown }>({})
  const load = useCallback(() => { set(s => ({ data: s.data })); return api<R>('GET', url).then(data => set({ data }), error => set({ error })) }, [url])
  useEffect(() => { load() }, [load])
  return { ...state, load }
}
const Loaded = <R,>({ s, children }: { s: ReturnType<typeof useLoad<R>>; children: (d: R) => ReactNode }) =>
  s.error ? <div className="err" role="alert">{errorText(s.error)} <button className="btn" onClick={s.load}>{t('retry')}</button></div> : s.data ? <>{children(s.data)}</> : <p role="status">{t('loading')}</p>

const Field = ({ label, hint, children }: { label: Key; hint?: Key; children: ReactNode }) => <label className="f"><span>{t(label)}</span>{children}{hint && <small>{t(hint)}</small>}</label>
const Options = ({ list, prefix }: { list: readonly string[]; prefix: string }) => list.map(x => <option key={x} value={x}>{t(prefix + x)}</option>)
const Head = ({ title, children }: { title: Key; children?: ReactNode }) => <div className="head"><h1>{t(title)}</h1>{children}</div>

/** A form that shows progress and errors, and cannot be sent twice. */
function Form({ onSend, submit, children, extra }: { onSend: (d: Record<string, string>) => Promise<unknown>; submit: Key; children: ReactNode; extra?: ReactNode }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>()
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError(undefined)
    try { await onSend(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) } catch (x) { setError(x) } finally { setBusy(false) }
  }
  return <form onSubmit={send}>{error !== undefined && <p className="err" role="alert">{errorText(error)}</p>}{children}<div className="row"><button className="btn main" disabled={busy}>{t(submit)}</button>{extra}</div></form>
}
function Dialog({ title, onClose, children }: { title: Key; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} onClose={onClose} aria-label={t(title)}><h2>{t(title)}</h2>{children}</dialog>
}
const Cancel = ({ onClick }: { onClick: () => void }) => <button type="button" className="btn" onClick={onClick}>{t('cancel')}</button>
const newPassword = { name: 'password', type: 'password', minLength: 10, maxLength: 128, required: true, autoComplete: 'new-password', dir: 'ltr' } as const

function Projects({ me }: { me: Me }) {
  const s = useLoad<Project[]>('/projects'), [open, setOpen] = useState<Project | 'new'>(), [q, setQ] = useState('')
  const can = me.permissions.includes('projects:edit'), p = open === 'new' ? undefined : open, close = () => setOpen(undefined)
  return <>
    <Head title="projects">{can && <button className="btn main" onClick={() => setOpen('new')}>{t('newProject')}</button>}</Head>
    <Loaded s={s}>{all => {
      const list = all.filter(x => `${x.name} ${x.code} ${x.location}`.toLowerCase().includes(q.trim().toLowerCase()))
      return !all.length ? <div className="empty"><p>{t(can ? 'noProjectsAdd' : 'noProjects')}</p></div> : <>
        <input className="search" type="search" aria-label={t('search')} placeholder={t('search')} value={q} onChange={e => setQ(e.target.value)} />
        {list.length ? <div className="scroll"><table><thead><tr>{(['code', 'name', 'location', 'type', 'stage', 'status'] as const).map(k => <th key={k}>{t(k)}</th>)}{can && <th />}</tr></thead>
          <tbody>{list.map(x => <tr key={x.id}><td className="num">{x.code}</td><td><b>{x.name}</b></td><td>{x.location || '-'}</td><td>{t('t.' + x.type)}</td><td>{t('s.' + x.stage)}</td><td><span className={'tag ' + x.status}>{t('st.' + x.status)}</span></td>{can && <td><button className="btn" aria-label={`${t('edit')} ${x.name}`} onClick={() => setOpen(x)}>{t('edit')}</button></td>}</tr>)}</tbody></table></div> : <p>{t('noMatch')}</p>}
      </>
    }}</Loaded>
    {open && <Dialog title={p ? 'edit' : 'newProject'} onClose={close}><Form submit="save" extra={<Cancel onClick={close} />} onSend={async d => { await (p ? api('PATCH', '/projects/' + p.id, { ...d, version: p.version }) : api('POST', '/projects', d)); close(); s.load() }}>
      <Field label="name"><input name="name" required minLength={2} maxLength={120} defaultValue={p?.name} /></Field>
      <Field label="code" hint="codeHint"><input name="code" required pattern="[A-Za-z0-9]{2,8}" dir="ltr" defaultValue={p?.code} /></Field>
      <Field label="location"><input name="location" maxLength={200} defaultValue={p?.location} /></Field>
      <div className="pair"><Field label="type"><select name="type" defaultValue={p?.type}><Options list={TYPES} prefix="t." /></select></Field>
        <Field label="stage"><select name="stage" defaultValue={p?.stage}><Options list={STAGES} prefix="s." /></select></Field>
        <Field label="status"><select name="status" defaultValue={p?.status}><Options list={STATUSES} prefix="st." /></select></Field></div>
    </Form></Dialog>}
  </>
}

function Users() {
  const s = useLoad<User[]>('/users'), r = useLoad<Role[]>('/roles'), [open, setOpen] = useState<User | 'new'>(), u = open === 'new' ? undefined : open
  const close = () => setOpen(undefined), done = () => { close(); s.load() }
  return <>
    <Head title="users"><button className="btn main" onClick={() => setOpen('new')}>{t('newUser')}</button></Head>
    <Loaded s={r}>{roles => <><Loaded s={s}>{all => <div className="scroll"><table><thead><tr><th>{t('name')}</th><th>{t('email')}</th><th>{t('role')}</th><th>{t('status')}</th><th /></tr></thead>
      <tbody>{all.map(x => <tr key={x.id}><td><b>{x.name}</b></td><td className="num">{x.email}</td><td>{roleName(roles.find(y => y.id === x.roleId)?.name ?? '')}</td><td><span className={'tag ' + (x.active ? 'active' : 'disabled')}>{t(x.active ? 'active' : 'disabled')}</span></td><td><button className="btn" aria-label={`${t('edit')} ${x.name}`} onClick={() => setOpen(x)}>{t('edit')}</button></td></tr>)}</tbody></table></div>}</Loaded>
      {open && <Dialog title={u ? 'edit' : 'newUser'} onClose={close}>
        <Form submit="save" extra={<Cancel onClick={close} />} onSend={async d => { await (u ? api('PATCH', '/users/' + u.id, d) : api('POST', '/users', d)); done() }}>
          <Field label="name"><input name="name" required minLength={2} maxLength={120} defaultValue={u?.name} /></Field>
          {!u && <Field label="email"><input name="email" type="email" required dir="ltr" autoComplete="off" /></Field>}
          <Field label="role"><select name="roleId" required defaultValue={u?.roleId ?? ''}><option value="" disabled hidden />{roles.map(x => <option key={x.id} value={x.id}>{roleName(x.name)}</option>)}</select></Field>
          {!u && <Field label="firstPassword" hint="firstPasswordHint"><input {...newPassword} /></Field>}
        </Form>
        {u && <><h2>{t('resetPassword')}</h2><p className="mut">{t('resetHint')}</p><Form submit="resetPassword" onSend={async d => { await api('POST', `/users/${u.id}/password`, d); done() }}><Field label="next" hint="passwordHint"><input {...newPassword} /></Field></Form>
          <h2>{t('status')}</h2><Form submit={u.active ? 'disable' : 'enable'} onSend={async () => { await api('PATCH', '/users/' + u.id, { active: !u.active }); done() }}>{null}</Form></>}
      </Dialog>}</>}</Loaded>
  </>
}

function Roles() {
  const s = useLoad<Role[]>('/roles'), [open, setOpen] = useState<Role | 'new'>(), r = open === 'new' ? undefined : open, close = () => setOpen(undefined)
  return <>
    <Head title="roles"><button className="btn main" onClick={() => setOpen('new')}>{t('newRole')}</button></Head><p className="mut">{t('rolesHint')}</p>
    <Loaded s={s}>{all => <div className="scroll"><table><thead><tr><th>{t('role')}</th><th>{t('permission')}</th><th /></tr></thead>
      <tbody>{all.map(x => <tr key={x.id}><td><b>{roleName(x.name)}</b></td><td>{x.permissions.map(p => t(p)).join(lang === 'ar' ? '، ' : ', ') || '-'}</td><td><button className="btn" aria-label={`${t('edit')} ${roleName(x.name)}`} onClick={() => setOpen(x)}>{t('edit')}</button></td></tr>)}</tbody></table></div>}</Loaded>
    {open && <Dialog title={r ? 'edit' : 'newRole'} onClose={close}><Form submit="save" extra={<Cancel onClick={close} />} onSend={async d => { await api(r ? 'PATCH' : 'POST', '/roles' + (r ? '/' + r.id : ''), { name: d.name, permissions: PERMISSIONS.filter(p => p in d) }); close(); s.load() }}>
      <Field label="name"><input name="name" required minLength={2} maxLength={120} defaultValue={r?.name} /></Field>
      {PERMISSIONS.map(p => <label key={p} className="chk"><input type="checkbox" name={p} defaultChecked={r?.permissions.includes(p)} />{t(p)}</label>)}
    </Form></Dialog>}
  </>
}

function Audit() {
  const [rows, setRows] = useState<AuditEntry[]>([]), [end, setEnd] = useState(false), [error, setError] = useState<unknown>(), started = useRef(false)
  const load = (before?: number) => { setError(undefined); return api<AuditEntry[]>('GET', '/audit?limit=50' + (before ? '&before=' + before : '')).then(x => { setRows(o => [...o, ...x]); setEnd(x.length < 50) }, setError) }
  useEffect(() => { if (!started.current) { started.current = true; load() } }, [])
  const label = (e: AuditEntry) => { const d = e.details as { after?: { name?: string }; before?: { name?: string } }; return `${t('n.' + e.entity)}${d.after?.name ? ': ' + (e.entity === 'role' ? roleName(d.after.name) : d.after.name) : ''}` }
  return <><Head title="audit" /><p className="mut">{t('auditHint')}</p>{error !== undefined && <p className="err" role="alert">{errorText(error)}</p>}
    <div className="scroll"><table><thead><tr>{(['when', 'who', 'action', 'item', 'details'] as const).map(k => <th key={k}>{t(k)}</th>)}</tr></thead>
      <tbody>{rows.map(e => <tr key={e.id}><td className="num">{new Date(e.at).toLocaleString('en-GB')}</td><td className="num">{e.userEmail}</td><td>{t('a.' + e.action)}</td><td>{label(e)}</td><td>{Object.keys(e.details as object).length ? <details><summary>{t('details')}</summary><pre>{JSON.stringify(e.details, null, 1)}</pre></details> : '-'}</td></tr>)}</tbody></table></div>
    {!end && <div className="row"><button className="btn" onClick={() => load(rows.at(-1)?.id)}>{t('more')}</button></div>}</>
}

function Settings() {
  const [n, setN] = useState(0)
  return <><Head title="settings" /><h2 style={{ marginTop: 0 }}>{t('changePassword')}</h2>{n > 0 && <p className="ok" role="status">{t('saved')}</p>}
    <div style={{ maxWidth: 420 }}><Form key={n} submit="save" onSend={async d => { await api('POST', '/api/auth/change-password', { currentPassword: d.current, newPassword: d.password }); setN(n + 1) }}>
      <Field label="current"><input name="current" type="password" required autoComplete="current-password" dir="ltr" /></Field><Field label="next" hint="passwordHint"><input {...newPassword} /></Field></Form></div>
    <h2>{t('features')}</h2><div className="scroll"><table><thead><tr><th>{t('name')}</th><th>{t('status')}</th><th>{t('milestone')}</th></tr></thead><tbody>{FEATURES.map(f => <tr key={f.key}><td>{t('x.' + f.key)}</td><td><span className={'tag ' + f.status}>{t('f.' + f.status)}</span></td><td className="num">{f.milestone}</td></tr>)}</tbody></table></div></>
}

function Gate({ setup, onIn, toggle }: { setup: boolean; onIn: () => void; toggle: ReactNode }) {
  return <div className="gate"><div className="brand"><img src="/logo.png" alt="MMG" /><h1>{t('app')}</h1></div><div style={{ display: 'grid' }}><div style={{ margin: 'auto', width: '100%' }}>
    <Form submit={setup ? 'createAdmin' : 'signIn'} extra={toggle} onSend={async d => { if (setup) await api('POST', '/setup', d); await api('POST', '/api/auth/sign-in/email', { email: d.email, password: d.password }); onIn() }}>
      <h2 style={{ marginTop: 0 }}>{t(setup ? 'setupTitle' : 'signIn')}</h2>{setup && <p className="mut">{t('setupHint')}</p>}
      {setup && <Field label="name"><input name="name" required minLength={2} autoComplete="name" /></Field>}
      <Field label="email"><input name="email" type="email" required autoComplete="username" dir="ltr" /></Field>
      <Field label="password" hint={setup ? 'passwordHint' : undefined}>{setup ? <input {...newPassword} /> : <input name="password" type="password" required autoComplete="current-password" dir="ltr" />}</Field>
    </Form></div></div></div>
}

const PAGES: { key: Key; need?: Permission; el: (p: { me: Me }) => ReactNode }[] = [
  { key: 'projects', need: 'projects:view', el: Projects }, { key: 'users', need: 'users:manage', el: Users }, { key: 'roles', need: 'users:manage', el: Roles },
  { key: 'audit', need: 'audit:view', el: Audit }, { key: 'settings', el: Settings },
]
function App() {
  const [me, setMe] = useState<Me | null>(), [setup, setSetup] = useState(false), [error, setError] = useState<unknown>(), [, redraw] = useState(0), [hash, setHash] = useState(location.hash.slice(1))
  const start = useCallback(async () => {
    setError(undefined)
    try { setMe(await api<Me>('GET', '/me')) } catch (e) {
      if ((e as Error).message !== 'signed_out') return setError(e)
      setSetup((await api<{ needed: boolean }>('GET', '/setup')).needed); setMe(null)
    }
  }, [])
  useEffect(() => { setLang(lang); start(); const h = () => setHash(location.hash.slice(1)), out = () => setMe(null); addEventListener('hashchange', h); addEventListener('signed-out', out); return () => { removeEventListener('hashchange', h); removeEventListener('signed-out', out) } }, [start])
  const toggle = <button type="button" className="btn" lang={lang === 'ar' ? 'en' : 'ar'} onClick={() => { setLang(lang === 'ar' ? 'en' : 'ar'); redraw(n => n + 1) }}>{lang === 'ar' ? 'English' : 'العربية'}</button>
  if (error !== undefined) return <main><p className="err" role="alert">{errorText(error)}</p><button className="btn" onClick={start}>{t('retry')}</button></main>
  if (me === undefined) return <main role="status">{t('loading')}</main>
  if (!me) return <Gate setup={setup} onIn={start} toggle={toggle} />
  const pages = PAGES.filter(p => !p.need || me.permissions.includes(p.need)), page = pages.find(p => p.key === hash) ?? pages[0], Page = page.el
  return <div className="shell"><aside className="side"><img src="/logo.png" alt="MMG" /><nav>{pages.map(p => <a key={p.key} href={'#' + p.key} aria-current={p === page ? 'page' : undefined}>{t(p.key)}</a>)}</nav>
    <div className="me"><b>{me.name}</b><span>{roleName(me.role)}</span><br />{toggle}<button onClick={() => api('POST', '/api/auth/sign-out', {}).then(() => { location.hash = ''; setSetup(false); setMe(null) }, setError)}>{t('signOut')}</button></div></aside><main key={page.key}><Page me={me} /></main></div>
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
