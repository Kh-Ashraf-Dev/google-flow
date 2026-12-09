import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, fmt } from '../api.ts'
import { AuditLog, Tabs, UsageReport, type AuditEntry, type Report } from './Reports.tsx'

// The owner company's page: usage, money and the audit log, and the client's admin accounts.
// Nothing here changes anyone's credits or content; it does set the platform's daily Google spend cap.
type Overview = {
  pool: number
  spentToday: number
  googleUsdToday: number
  dailySpendCapUsd: number
  report: Report
  admins: { id: number; name: string; email: string; disabled: boolean }[]
  audit: AuditEntry[]
}
type Tab = 'usage' | 'admins' | 'audit'

export function Company() {
  const [ov, setOv] = useState<Overview | null>(null)
  const [days, setDays] = useState(30)
  const [tab, setTab] = useState<Tab>('usage')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      setOv(await api<Overview>(`/company/overview?days=${days}`))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [days])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load
    load()
    const t = setInterval(load, 30000)
    return () => clearInterval(t)
  }, [load])

  return (
    <div className="page">
      <div className="page-head">
        <div className="col">
          <h1>Usage overview</h1>
          <span className="faint small">Credits and Google cost across the platform.</span>
        </div>
      </div>
      {error && <div className="error-text">{error}</div>}
      {ov && <>
        <div className="stats">
          <div className="stat"><span className="faint small">Credit pool left</span><span className="v num">{fmt(ov.pool)}</span><span className="faint small">not yet given to anyone</span></div>
          <div className="stat"><span className="faint small">Credits used today</span><span className="v num">{fmt(ov.spentToday)}</span></div>
          <div className="stat"><span className="faint small">Google cost today</span><span className="v num">${ov.googleUsdToday.toFixed(2)}</span><span className="faint small">daily cap ${ov.dailySpendCapUsd}</span></div>
          <div className="stat"><span className="faint small">Google cost · {days === 1 ? 'today' : `${days} days`}</span><span className="v num">${ov.report.googleUsd.toFixed(2)}</span><span className="faint small num">{fmt(ov.report.total)} credits</span></div>
        </div>
        <SpendCap cap={ov.dailySpendCapUsd} usedToday={ov.googleUsdToday} onSaved={load} />
        <Tabs<Tab> value={tab} onChange={setTab} tabs={[['usage', 'Usage'], ['admins', 'Admins'], ['audit', 'Audit log']]} />
        {tab === 'usage' && <UsageReport report={ov.report} days={days} onDays={setDays} />}
        {tab === 'admins' && <Admins admins={ov.admins} onCreated={load} />}
        {tab === 'audit' && <AuditLog entries={ov.audit} />}
      </>}
    </div>
  )
}

// The platform's daily Google spend cap: once today's Google cost reaches it, generating
// stops for everyone until tomorrow. Only the owner company sets it.
function SpendCap({ cap, usedToday, onSaved }: { cap: number; usedToday: number; onSaved: () => Promise<void> }) {
  const [value, setValue] = useState(String(cap))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  // Keep the field in step with the server unless the owner is typing a new value.
  const [lastCap, setLastCap] = useState(cap)
  if (cap !== lastCap) { setLastCap(cap); setValue(String(cap)) }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const usd = Number(value)
    if (value.trim() === '' || !Number.isFinite(usd) || usd < 0) { setError('Enter an amount in USD'); return }
    if (usd < usedToday && !confirm(`Today's Google cost is already $${usedToday.toFixed(2)}. A cap of $${usd} stops all generating right away. Continue?`)) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      await api('/company/spend-cap', { usd }, 'PUT')
      setSuccess(`Daily cap set to $${usd}.`)
      await onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h3>Daily Google spend cap</h3>
      <span className="faint small">When today's Google cost reaches this amount, generating stops for everyone until tomorrow. Admins see it but can't change it.</span>
      <div className="row" style={{ marginTop: 10 }}>
        <label className="field" style={{ maxWidth: 200 }}><span>Cap (USD per day)</span>
          <input className="input num" type="number" min={0} max={100000} step="any" value={value} onChange={(e) => setValue(e.target.value)} disabled={saving} />
        </label>
        <button className="btn" disabled={saving || Number(value) === cap}>{saving ? 'Saving…' : 'Save cap'}</button>
        {success && <span className="small" role="status">{success}</span>}
      </div>
      {error && <div className="error-text" role="alert">{error}</div>}
    </form>
  )
}

function Admins({ admins, onCreated }: { admins: Overview['admins']; onCreated: () => Promise<void> }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      await api('/company/admins', { name: fields.get('name'), email: fields.get('email'), password: fields.get('password') })
      form.reset()
      setSuccess(`Admin account created for ${String(fields.get('email'))}.`)
      await onCreated()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return <>
    <form className="card" onSubmit={submit}>
      <h3>Add admin account</h3>
      <fieldset className="account-fields" disabled={saving}>
        <label className="field"><span>Name</span><input className="input" name="name" dir="auto" required maxLength={120} /></label>
        <label className="field"><span>Email</span><input className="input" name="email" type="email" required maxLength={254} /></label>
        <label className="field"><span>Password</span><input className="input" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={72} /></label>
      </fieldset>
      <div className="row">
        <button className="btn" disabled={saving}>{saving ? 'Creating…' : 'Create admin'}</button>
        {success && <span className="small" role="status">{success}</span>}
      </div>
      {error && <div className="error-text" role="alert">{error}</div>}
    </form>
    <div className="card tight">
      <h3 className="card-head">Admins</h3>
      <div className="table-wrap">
        <table className="table">
          <tbody>
            {admins.map((a) => (
              <tr key={a.id}>
                <td className="strong">{a.name}{a.disabled && <span className="badge warn" style={{ marginLeft: 6 }}>Disabled</span>}</td>
                <td className="faint small">{a.email}</td>
              </tr>
            ))}
            {admins.length === 0 && <tr><td className="faint small">No admins yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  </>
}
