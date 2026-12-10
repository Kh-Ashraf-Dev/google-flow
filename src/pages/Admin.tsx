import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { AppProps } from '../App.tsx'
import { api, fmt, timeAgo, type Allowance, type Job } from '../api.ts'
import { AuditLog, Limit, ROLE_LABEL, Tabs, UsageReport, type AuditEntry, type Report } from './Reports.tsx'

type Overview = {
  pool: number
  spentToday: number
  googleUsdToday: number
  dailySpendCapUsd: number
  jobsToday: Record<string, number>
  departments: { id: number; name: string }[]
  users: { id: number; name: string; email: string; role: string; disabled: boolean; departmentId: number | null; balance: number; allowance: Allowance }[]
  requests: { id: number; user_id: number; name: string; department: string | null; amount: number; reason: string; created_at: number }[]
  jobs: Job[]
  audit: AuditEntry[]
}
type Policy = {
  rules: { id: number; name: string; description: string; action: 'block' | 'review'; active: number }[]
  keywords: { id: number; word: string }[]
}
type GoogleLog = {
  rejections: { id: number; kind: string; modelKey: string; prompt: string; userName: string; createdAt: number; code: string; reasonAr: string; googleMessage: string }[]
  phrases: { id: number; phrase: string }[]
}
type Tab = 'overview' | 'people' | 'usage' | 'policy' | 'google' | 'activity'

const STATUS: Record<string, [string, string]> = {
  running: ['Running', 'accent'], reserved: ['Starting', 'accent'], succeeded: ['Done', 'success'], failed: ['Refunded', 'danger'], blocked: ['Blocked', 'danger'],
}

export function Admin({ refreshMe }: AppProps) {
  const [ov, setOv] = useState<Overview | null>(null)
  const [policy, setPolicy] = useState<Policy | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [google, setGoogle] = useState<GoogleLog | null>(null)
  const [days, setDays] = useState(7)
  const [tab, setTab] = useState<Tab>('overview')
  const [amounts, setAmounts] = useState<Record<number, string>>({})
  const [word, setWord] = useState('')
  const [error, setError] = useState('')
  const [changingStatus, setChangingStatus] = useState<number | null>(null)
  const [resetUser, setResetUser] = useState<Overview['users'][number] | null>(null)
  const [passwordNotice, setPasswordNotice] = useState('')

  const load = useCallback(async () => {
    const [o, p, r, g] = await Promise.all([api<Overview>('/admin/overview'), api<Policy>('/admin/policy'), api<Report>(`/admin/report?days=${days}`), api<GoogleLog>('/admin/google')])
    setGoogle(g)
    setOv(o)
    setPolicy(p)
    setReport(r)
  }, [days])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load
    load()
    const t = setInterval(load, 8000)
    return () => clearInterval(t)
  }, [load])

  async function act(fn: () => Promise<unknown>) {
    setError('')
    try {
      await fn()
      await Promise.all([load(), refreshMe()])
    } catch (err) {
      setError((err as Error).message)
    }
  }

  async function changeAccountStatus(user: Overview['users'][number]) {
    const disabled = !user.disabled
    if (disabled && !window.confirm(`Disable ${user.email}? This signs them out immediately.`)) return

    setChangingStatus(user.id)
    try {
      await act(() => api(`/admin/users/${user.id}/status`, { disabled }))
    } finally {
      setChangingStatus(null)
    }
  }

  if (!ov || !policy) return null
  const blocked = ov.jobsToday.blocked ?? 0
  const capPct = Math.min(100, (ov.googleUsdToday / ov.dailySpendCapUsd) * 100)

  return (
    <div className="page">
      <div className="page-head">
        <div className="col">
          <h1>Admin</h1>
          <span className="faint small">Ministry Media Office · {new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
        </div>
      </div>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[
        ['overview', 'Overview', ov.requests.length], ['people', 'People'], ['usage', 'Usage'], ['policy', 'Content policy'], ['google', 'Google refusals'], ['activity', 'Audit log'],
      ]} />
      {error && <div className="error-text">{error}</div>}

      {tab === 'overview' && <>
        <div className="stats">
          <div className="stat"><span className="faint small">Credit pool left</span><span className="v num">{fmt(ov.pool)}</span><span className="faint small">not yet given to anyone</span></div>
          <div className="stat"><span className="faint small">Credits used today</span><span className="v num">{fmt(ov.spentToday)}</span><span className="faint small">{(ov.jobsToday.succeeded ?? 0)} done · {(ov.jobsToday.failed ?? 0)} refunded</span></div>
          <div className="stat">
            <span className="faint small">Google cost today</span>
            <span className="v num">${ov.googleUsdToday.toFixed(2)}</span>
            <div className="meter"><i style={{ width: `${capPct}%`, background: capPct > 80 ? 'var(--danger)' : undefined }} /></div>
            <span className={capPct >= 80 ? 'small bad' : 'faint small'}>
              {capPct >= 100 ? `Daily cap of $${ov.dailySpendCapUsd} reached: generating is stopped until tomorrow`
                : capPct >= 80 ? `${Math.round(capPct)}% of the $${ov.dailySpendCapUsd} daily cap used: everyone sees a warning`
                : `daily cap $${ov.dailySpendCapUsd}`}
            </span>
          </div>
          <div className="stat"><span className="faint small">Blocked by policy today</span><span className={`v num ${blocked ? 'bad' : ''}`}>{blocked}</span><span className="faint small">no credits used</span></div>
        </div>

        <div className="card">
          <div className="row"><h3>Credit requests</h3>{ov.requests.length > 0 && <span className="badge accent">{ov.requests.length}</span>}</div>
          {ov.requests.length === 0 && <span className="faint small">No pending requests.</span>}
          {ov.requests.map((r) => (
            <div key={r.id} className="row request-row">
              <div className="avatar">{r.name.split(' ').map((p) => p[0]).join('').slice(0, 2)}</div>
              <div className="col" style={{ flex: 1, gap: 2, minWidth: 180 }}>
                <span><span className="strong">{r.name}</span> <span className="faint small">· {r.department ?? 'No department'} · {timeAgo(r.created_at)}</span></span>
                <span className="small muted" dir="auto">“{r.reason}”</span>
              </div>
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <input className="input num input-sm" style={{ width: 90 }} aria-label="Credits to give" value={amounts[r.id] ?? String(r.amount)} onChange={(e) => setAmounts({ ...amounts, [r.id]: e.target.value })} />
                <button className="btn ghost sm" onClick={() => act(() => api(`/admin/topups/${r.id}/deny`, {}))}>Deny</button>
                <button className="btn sm" onClick={() => act(() => api(`/admin/topups/${r.id}/approve`, { amount: Number(amounts[r.id] ?? r.amount) }))}>Approve</button>
              </div>
            </div>
          ))}
        </div>

        <div className="card tight">
          <h3 className="card-head">Latest generations</h3>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Who</th><th>Prompt</th><th>Status</th><th className="r">Credits</th><th className="r">When</th></tr></thead>
              <tbody>
                {ov.jobs.map((j) => {
                  const [label, tone] = STATUS[j.status] ?? [j.status, '']
                  return (
                    <tr key={j.id}>
                      <td className="nowrap">{j.userName}</td>
                      <td className="small muted ellipsis" dir="auto">{j.promptOriginal}</td>
                      <td className="nowrap"><span className={`badge ${tone}`}>{label}</span>{j.needsReview && <span className="badge warn" style={{ marginLeft: 4 }}>review</span>}</td>
                      <td className="r num">{j.status === 'blocked' ? '0' : j.status === 'failed' ? `↺ ${j.estimatedCost}` : (j.actualCost ?? j.estimatedCost)}</td>
                      <td className="r faint small num nowrap">{timeAgo(j.createdAt)}</td>
                    </tr>
                  )
                })}
                {ov.jobs.length === 0 && <tr><td colSpan={5} className="faint small">No generations yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </>}

      {tab === 'people' && <>
        <CreateAccount departments={ov.departments} onCreated={load} />
        <div className="card tight">
          <div className="col card-head" style={{ gap: 2 }}>
            <h3>People</h3>
            <span className="faint small">The daily limit caps how fast someone can spend. Approving a request lifts it for that day. A department leader sees their team’s usage and requests.</span>
          </div>
          {passwordNotice && <p className="small" role="status">{passwordNotice}</p>}
          {resetUser && (
            <ResetPassword key={resetUser.id} user={resetUser} onCancel={() => setResetUser(null)} onSaved={() => {
              setPasswordNotice(`Password updated for ${resetUser.email}.`)
              setResetUser(null)
              void load().catch(() => {})
            }} />
          )}
          <div className="table-wrap">
            <table className="table people-table">
              <thead><tr><th>Name</th><th>Role</th><th>Department</th><th style={{ width: 150 }}>Today</th><th className="r">Daily limit</th><th className="r">Balance</th><th className="r">Give credits</th><th className="r">Account</th></tr></thead>
              <tbody>
                {ov.users.map((u) => {
                  const a = u.allowance
                  const cap = a.limit == null ? null : a.limit + a.extra
                  const pct = cap ? Math.min(100, (a.spent / cap) * 100) : 0
                  const managed = u.role === 'employee' || u.role === 'leader'
                  return (
                    <tr key={u.id}>
                      <td><div className="col" style={{ gap: 0 }}><span className="strong nowrap">{u.name}{u.disabled && <span className="badge warn" style={{ marginLeft: 6 }}>Disabled</span>}</span><span className="faint small">{u.email}</span></div></td>
                      <td>
                        {managed ? (
                          <select className="input input-sm" value={u.role} aria-label={`Role for ${u.email}`}
                            onChange={(e) => act(() => api(`/admin/users/${u.id}/role`, { role: e.target.value }))}>
                            <option value="employee">Employee</option>
                            <option value="leader">Dept. leader</option>
                          </select>
                        ) : <span className="badge">{ROLE_LABEL[u.role] ?? u.role}</span>}
                      </td>
                      <td>
                        <DepartmentEditor key={u.departmentId ?? 'none'} user={u} departments={ov.departments}
                          onSave={(departmentId) => act(() => api(`/admin/users/${u.id}/department`, { departmentId }))} />
                      </td>
                      <td>
                        <div className="col" style={{ gap: 4 }}>
                          <span className="small num nowrap">{fmt(a.spent)}{cap != null ? ` / ${fmt(cap)}` : ''}{a.extra > 0 && <span className="faint"> (+{fmt(a.extra)})</span>}</span>
                          {cap != null && <div className="meter"><i style={{ width: `${pct}%`, background: pct >= 100 ? 'var(--danger)' : pct > 80 ? 'var(--warn)' : undefined }} /></div>}
                        </div>
                      </td>
                      <td className="r"><Limit key={String(a.limit)} value={a.limit} onSave={(n) => act(() => api(`/admin/users/${u.id}/limit`, { limit: n }))} /></td>
                      <td className="r num">{fmt(u.balance)}</td>
                      <td className="r"><Allocate onGive={(n) => act(() => api('/admin/allocate', { userId: u.id, amount: n }))} /></td>
                      <td className="r">
                        {managed && (
                          <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                            <button className="btn sm secondary nowrap" disabled={resetUser !== null} onClick={() => {
                              setPasswordNotice('')
                              setResetUser(u)
                            }}>
                              Reset password
                            </button>
                            <button className="btn sm secondary" disabled={changingStatus !== null} aria-label={`${u.disabled ? 'Reactivate' : 'Disable'} ${u.email}`} onClick={() => void changeAccountStatus(u)}>
                              {changingStatus === u.id ? 'Saving…' : u.disabled ? 'Reactivate' : 'Disable'}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </>}

      {tab === 'usage' && report && <UsageReport report={report} days={days} onDays={setDays} />}

      {tab === 'policy' && (
        <div className="grid-2 policy-grid">
          <div className="card">
            <div className="col" style={{ gap: 2 }}>
              <h3>Content policy</h3>
              <span className="faint small">Checked before every generation · blocked prompts never use credits</span>
            </div>
            {policy.rules.map((r) => (
              <div key={r.id} className="row" style={{ gap: 12, alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                <div className="col" style={{ flex: 1, gap: 2 }}>
                  <span className={r.active ? 'strong' : 'strong faint'}>{r.name}</span>
                  <span className="faint small">{r.description}</span>
                </div>
                <span className={`badge ${r.action === 'block' ? 'danger' : 'warn'}`}>{r.action === 'block' ? 'Block' : 'Review'}</span>
                <button className={`toggle ${r.active ? 'on' : ''}`} aria-label={`Turn ${r.name} ${r.active ? 'off' : 'on'}`} onClick={() => act(() => api(`/admin/policy/rules/${r.id}`, { active: !r.active }))} />
              </div>
            ))}
          </div>

          <div className="card">
            <div className="col" style={{ gap: 2 }}>
              <h3>Blocked words</h3>
              <span className="faint small">Arabic and English · checked instantly, before the AI check</span>
            </div>
            <form className="row" style={{ flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); if (word.trim()) act(async () => { await api('/admin/policy/keywords', { word }); setWord('') }) }}>
              <input className="input" dir="auto" placeholder="Add a word or phrase" value={word} onChange={(e) => setWord(e.target.value)} />
              <button className="btn sm secondary" disabled={!word.trim()}>Add</button>
            </form>
            <div className="chips">
              {policy.keywords.map((k) => (
                <span key={k.id} className="chip" dir="auto">{k.word}<button aria-label={`Remove ${k.word}`} onClick={() => act(() => api(`/admin/policy/keywords/${k.id}`, undefined, 'DELETE'))}>×</button></span>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'google' && google && <GoogleRefusals log={google} act={act} />}

      {tab === 'activity' && <AuditLog entries={ov.audit} />}
    </div>
  )
}

function CreateAccount({ departments, onCreated }: { departments: Overview['departments']; onCreated: () => Promise<void> }) {
  const [role, setRole] = useState<'employee' | 'leader'>('employee')
  const [limit, setLimit] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    const email = String(fields.get('email')).trim()
    const departmentId = fields.get('departmentId')
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      await api('/admin/users', {
        name: fields.get('name'),
        email,
        role,
        password: fields.get('password'),
        departmentId: departmentId ? Number(departmentId) : null,
        limit: limit === '' ? null : Number(limit),
      })
      form.reset()
      setRole('employee')
      setLimit('')
      setSuccess(`Account created for ${email}.`)
      await onCreated().catch(() => setError('Account created. The people list could not refresh yet.'))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h3>Add account</h3>
      <fieldset className="account-fields" disabled={saving}>
        <label className="field">
          <span>Name</span>
          <input className="input" name="name" dir="auto" required maxLength={120} />
        </label>
        <label className="field">
          <span>Email</span>
          <input className="input" name="email" type="email" required maxLength={254} />
        </label>
        <label className="field">
          <span>Role</span>
          <select className="input" value={role} onChange={(event) => setRole(event.target.value === 'leader' ? 'leader' : 'employee')}>
            <option value="employee">Employee</option>
            <option value="leader">Department leader</option>
          </select>
        </label>
        <label className="field">
          <span>Department</span>
          <select className="input" name="departmentId" required={role === 'leader'}>
            <DepartmentOptions departments={departments} />
          </select>
        </label>
        <label className="field">
          <span>Daily limit (credits)</span>
          <input className="input num" type="number" min={1} max={2147483647} step={1} placeholder="No limit" value={limit} onChange={(event) => setLimit(event.target.value)} />
          <small className="faint">{limit ? `≈ $${(Number(limit) * 0.08).toFixed(2)} per day in credits` : '500 credits ≈ $40'}</small>
        </label>
        <label className="field">
          <span>Password</span>
          <input className="input" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={72} />
        </label>
      </fieldset>
      <div className="row">
        <button className="btn" disabled={saving}>{saving ? 'Creating…' : 'Create account'}</button>
        {success && <span className="small" role="status">{success}</span>}
      </div>
      {error && <div className="error-text" role="alert">{error}</div>}
    </form>
  )
}

function ResetPassword({ user, onCancel, onSaved }: {
  user: Overview['users'][number]
  onCancel: () => void
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const password = fields.get('password')
    if (password !== fields.get('confirmPassword')) {
      setError('The passwords must match.')
      return
    }

    setSaving(true)
    setError('')
    try {
      await api(`/admin/users/${user.id}/password`, { password })
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h4>Reset password for {user.email}</h4>
      <span className="faint small">Saving a new password signs this person out of all sessions.</span>
      <fieldset className="account-fields" disabled={saving}>
        <label className="field">
          <span>New password</span>
          <input className="input" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={72} />
        </label>
        <label className="field">
          <span>Confirm password</span>
          <input className="input" name="confirmPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={72} />
        </label>
      </fieldset>
      {error && <div className="error-text" role="alert">{error}</div>}
      <div className="row">
        <button className="btn sm" disabled={saving}>{saving ? 'Saving…' : 'Save password'}</button>
        <button className="btn sm secondary" type="button" disabled={saving} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

function DepartmentOptions({ departments }: { departments: Overview['departments'] }) {
  return <>
    <option value="">No department</option>
    {departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
  </>
}

function DepartmentEditor({ user, departments, onSave }: {
  user: Overview['users'][number]
  departments: Overview['departments']
  onSave: (departmentId: number | null) => Promise<void>
}) {
  const saved = user.departmentId?.toString() ?? ''
  const [value, setValue] = useState(saved)
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    try {
      await onSave(value === '' ? null : Number(value))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="row" style={{ flexWrap: 'nowrap' }} onSubmit={submit}>
      <select className="input input-sm" value={value} disabled={saving}
        aria-label={`Department for ${user.email}`} onChange={(event) => setValue(event.target.value)}>
        <DepartmentOptions departments={departments} />
      </select>
      {value !== saved && <button className="btn sm secondary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>}
    </form>
  )
}

function Allocate({ onGive }: { onGive: (n: number) => void }) {
  const [v, setV] = useState('')
  return (
    <form className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); const n = Number(v); if (n > 0) { onGive(n); setV('') } }}>
      <input className="input num input-sm" style={{ width: 84 }} placeholder="500" aria-label="Credits to give" value={v} onChange={(e) => setV(e.target.value)} />
      <button className="btn sm secondary" disabled={!(Number(v) > 0)}>Give</button>
    </form>
  )
}

// What Google's own filter refused (on top of the Ministry's policy), and the wording the prompt
// check warns about. A new kind of refusal here is a phrase to add, so the next person is warned first.
function GoogleRefusals({ log, act }: { log: GoogleLog; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [phrase, setPhrase] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="card">
        <div className="col" style={{ gap: 2 }}>
          <h3>Words Google tends to refuse</h3>
          <span className="faint small">A prompt with one of these gets a warning before Generate, with a safer wording. The person can still generate anyway.</span>
          <span className="faint small rtl" dir="rtl">البرومت اللي فيه كلمة من دول بيظهر قبله تحذير وصياغة أأمن، والمستخدم يقدر يولّد برضه.</span>
        </div>
        <form className="row" style={{ flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); if (phrase.trim()) void act(async () => { await api('/admin/google/phrases', { phrase }); setPhrase('') }) }}>
          <input className="input" dir="auto" placeholder="Add a word or phrase" value={phrase} onChange={(e) => setPhrase(e.target.value)} />
          <button className="btn sm secondary" disabled={!phrase.trim()}>Add</button>
        </form>
        <div className="chips">
          {log.phrases.map((p) => (
            <span key={p.id} className="chip" dir="auto">{p.phrase}<button aria-label={`Remove ${p.phrase}`} onClick={() => act(() => api(`/admin/google/phrases/${p.id}`, undefined, 'DELETE'))}>×</button></span>
          ))}
        </div>
      </div>

      <div className="card tight">
        <h3 className="card-head">Refused by Google · latest {log.rejections.length}</h3>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Who</th><th>Prompt</th><th>Why</th><th className="r">When</th></tr></thead>
            <tbody>
              {log.rejections.map((r) => (
                <tr key={r.id} style={{ cursor: 'pointer', verticalAlign: 'top' }} onClick={() => setOpen(open === r.id ? null : r.id)}>
                  <td className="nowrap">{r.userName}<div className="faint small">{r.modelKey}</div></td>
                  <td className={open === r.id ? 'small muted' : 'small muted ellipsis'} dir="auto" style={open === r.id ? { whiteSpace: 'pre-wrap' } : undefined}>{r.prompt}</td>
                  <td className="small" style={{ minWidth: 260 }}>
                    <span className="rtl" dir="rtl">{r.reasonAr}</span>
                    {open === r.id && <div className="faint small" style={{ marginTop: 6 }}>Google: {r.googleMessage}</div>}
                  </td>
                  <td className="r faint small num nowrap">{timeAgo(r.createdAt)}</td>
                </tr>
              ))}
              {log.rejections.length === 0 && <tr><td colSpan={4} className="faint small">Google hasn’t refused anything yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
