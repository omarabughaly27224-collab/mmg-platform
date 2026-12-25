import { NOTICES, type NoticeKind } from '@mmg/schema'
import { useEffect } from 'react'
import { t } from './text.ts'
import { api, Form, Head, Loaded, useLoad } from './ui.tsx'

type Notice = { id: number; kind: NoticeKind; link: string; name: string; result: string | null; at: string; readAt: string | null }
export function Notices({ onRead }: { onRead: () => void }) {
  const s = useLoad<{ items: Notice[]; unread: number; off: NoticeKind[] }>('/notices')
  useEffect(() => { if (s.data?.unread) api('POST', '/notices/read', {}).then(onRead, () => { /* stays unread and is tried again on the next visit */ }) }, [s.data])
  return <><Head title="notices" /><Loaded s={s}>{d => <>
    {d.items.length ? <ul className="notices">{d.items.map(n => <li key={n.id} className={n.readAt ? '' : 'new'}><a href={'#' + n.link}>{t('no.' + n.kind)}: <b>{n.name}</b>{n.result && `, ${t((n.kind === 'decision' ? 'ps.' : 's.') + n.result)}`}</a> <span className="mut num">{new Date(n.at).toLocaleString('en-GB')}</span></li>)}</ul> : <div className="empty"><p>{t('noNotices')}</p></div>}
    <h2>{t('noticeSettings')}</h2><Form submit="save" onSend={async x => { await api('PUT', '/notices/settings', { off: NOTICES.filter(k => !(k in x)) }); await s.load() }}>{NOTICES.map(k => <label key={k} className="chk"><input type="checkbox" name={k} defaultChecked={!d.off.includes(k)} />{t('no.' + k)}</label>)}</Form></>}</Loaded></>
}
