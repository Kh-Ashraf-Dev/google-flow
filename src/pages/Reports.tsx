import { useState } from 'react'
import { fmt, timeAgo } from '../api.ts'

// Shared by the admin, department leader and owner company pages.

export type Report = {
  days: number
  total: number
  googleUsd: number
  teams: Record<string, number>
  people: { id: number; name: string; role: string; department: string | null; dailyLimit: number | null; credits: number; googleUsd: number; videos: number; images: number; failed: number; blocked: number; requests: number; lastActive: number | null }[]
}

export type AuditEntry = { id: number; action: string; details: string | null; createdAt: number; name: string | null }

export const ROLE_LABEL: Record<string, string> = { employee: 'Employee', leader: 'Dept. leader', admin: 'Admin', owner: 'Company' }

const ACTION: Record<string, string> = {
  'prompt.blocked': 'had a prompt blocked', 'job.created': 'started a generation', 'job.refunded': 'was refunded for a failed job',
  'topup.requested': 'requested credits', 'topup.approved': 'approved a credit request', 'topup.denied': 'denied a credit request',
  'credits.allocated': 'allocated credits', 'policy.keyword_added': 'added a blocked word', 'policy.keyword_removed': 'removed a blocked word', 'policy.google_phrase_added': 'added a word Google tends to refuse', 'policy.google_phrase_removed': 'removed a word Google tends to refuse',
  'policy.rule_on': 'turned a policy rule on', 'policy.rule_off': 'turned a policy rule off', login: 'signed in', seed: 'set up demo data',
  'user.created': 'created an account',
  'user.disabled': 'disabled an account',
  'user.enabled': 'reactivated an account',
  'user.department_changed': 'changed an account’s department',
  'user.role_changed': 'changed an account’s role',
  'user.password_reset': 'reset a password',
  'limit.changed': 'changed someone’s daily limit',
  'admin.created': 'created an admin account',
  'owner.account_created': 'created a company account',
  'character.created': 'created a character',
  'project.created': 'created a project',
}

export function DaysPicker({ days, onChange }: { days: number; onChange: (d: number) => void }) {
  return (
    <div className="seg">
      {[[1, 'Today'], [7, '7 days'], [30, '30 days']].map(([d, l]) => (
        <button key={d} className={days === d ? 'on' : ''} onClick={() => onChange(d as number)}>{l}</button>
      ))}
    </div>
  )
}

// Who used what over a period. showCost adds the Google cost in dollars per person.
export function UsageReport({ report, days, onDays, showCost = true, title = 'Who used what' }: {
  report: Report; days: number; onDays: (d: number) => void; showCost?: boolean; title?: string
}) {
  const top = report.people[0]?.credits || 1
  const teams = Object.entries(report.teams).filter(([, v]) => v > 0).map(([t, v]) => `${t} ${fmt(v)}`).join(' · ')
  return (
    <div className="card tight">
      <div className="row card-head">
        <div className="col" style={{ flex: 1, gap: 2 }}>
          <h3>{title}</h3>
          <span className="faint small num">{fmt(report.total)} credits{showCost ? ` · $${report.googleUsd.toFixed(2)} Google cost` : ''} · {teams || 'no usage yet'}</span>
        </div>
        <DaysPicker days={days} onChange={onDays} />
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Person</th><th style={{ width: '28%' }}>Credits used</th>{showCost && <th className="r">Google cost</th>}<th className="r">Videos</th><th className="r">Images</th><th className="r">Refunded</th><th className="r">Blocked</th><th className="r">Last active</th></tr></thead>
          <tbody>
            {report.people.map((p, i) => (
              <tr key={p.id}>
                <td><div className="col" style={{ gap: 0 }}><span className="strong">{p.name}</span><span className="faint small">{[p.department, p.role !== 'employee' && ROLE_LABEL[p.role]].filter(Boolean).join(' · ')}</span></div></td>
                <td>
                  <div className="row">
                    <div className="meter" style={{ flex: 1 }}><i style={{ width: `${(p.credits / top) * 100}%`, background: i === 0 && p.credits > 0 ? 'var(--warn)' : undefined }} /></div>
                    <span className="num small" style={{ width: 52, textAlign: 'right' }}>{fmt(p.credits)}</span>
                  </div>
                </td>
                {showCost && <td className="r num">${p.googleUsd.toFixed(2)}</td>}
                <td className="r num">{p.videos}</td>
                <td className="r num">{p.images}</td>
                <td className="r num">{p.failed}</td>
                <td className={`r num ${p.blocked ? 'bad' : ''}`}>{p.blocked}</td>
                <td className="r faint small num nowrap">{p.lastActive ? timeAgo(p.lastActive) : '—'}</td>
              </tr>
            ))}
            {report.people.length === 0 && <tr><td colSpan={8} className="faint small">No one yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function AuditLog({ entries }: { entries: AuditEntry[] }) {
  return (
    <div className="card tight">
      <h3 className="card-head">Audit log</h3>
      <div className="table-wrap">
        <table className="table">
          <tbody>
            {entries.map((a) => (
              <tr key={a.id}>
                <td className="small"><span className="strong">{a.name ?? 'System'}</span> <span className="muted">{ACTION[a.action] ?? a.action}</span></td>
                <td className="r faint small num nowrap">{timeAgo(a.createdAt)}</td>
              </tr>
            ))}
            {entries.length === 0 && <tr><td className="faint small">Nothing yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function Limit({ value, onSave }: { value: number | null; onSave: (n: number | null) => void }) {
  const [v, setV] = useState(value == null ? '' : String(value))
  const changed = v !== (value == null ? '' : String(value))
  return (
    <form className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); onSave(v.trim() ? Number(v) : null) }}>
      <input className="input num input-sm" style={{ width: 84 }} placeholder="No limit" aria-label="Daily limit" value={v} onChange={(e) => setV(e.target.value)} />
      <button className="btn sm secondary" disabled={!changed}>Set</button>
    </form>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string, number?][]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="seg tabs" role="tablist">
      {tabs.map(([id, label, count]) => (
        <button key={id} role="tab" aria-selected={value === id} className={value === id ? 'on' : ''} onClick={() => onChange(id)}>
          {label}{count ? <span className="badge accent tab-count">{count}</span> : null}
        </button>
      ))}
    </div>
  )
}
