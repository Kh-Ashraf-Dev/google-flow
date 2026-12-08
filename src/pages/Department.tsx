import { useCallback, useEffect, useState } from 'react'
import type { AppProps } from '../App.tsx'
import { api, fmt, timeAgo, type Allowance } from '../api.ts'
import { Limit, Tabs, UsageReport, type Report } from './Reports.tsx'

// The department leader's page: their team's usage and credit requests. Admins approve requests
// and give credits; the leader follows up and sets daily limits.
type Overview = {
  department: string | null
  people: { id: number; name: string; email: string; role: string; disabled: boolean; balance: number; allowance: Allowance }[]
  requests: { id: number; user_id: number; name: string; amount: number; reason: string; status: 'pending' | 'approved' | 'denied'; created_at: number }[]
  report: Report
}
type Tab = 'requests' | 'people' | 'usage'

const REQUEST_STATUS: Record<string, [string, string]> = { pending: ['Waiting for admin', 'accent'], approved: ['Approved', 'success'], denied: ['Denied', 'danger'] }

export function Department({ me }: AppProps) {
  const [ov, setOv] = useState<Overview | null>(null)
  const [days, setDays] = useState(7)
  const [tab, setTab] = useState<Tab>('requests')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      setOv(await api<Overview>(`/leader/overview?days=${days}`))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [days])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load
    load()
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [load])

  async function setLimit(userId: number, limit: number | null) {
    setError('')
    try {
      await api(`/leader/users/${userId}/limit`, { limit })
      await load()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const pending = ov?.requests.filter((r) => r.status === 'pending').length ?? 0

  return (
    <div className="page">
      <div className="page-head">
        <div className="col">
          <h1>{ov?.department ?? me.user.department ?? 'Department'}</h1>
          <span className="faint small">Your team’s usage and credit requests. Admins approve requests and give credits.</span>
        </div>
      </div>
      {error && <div className="error-text">{error}</div>}
      {ov && <>
        <Tabs<Tab> value={tab} onChange={setTab} tabs={[['requests', 'Credit requests', pending], ['people', 'Team'], ['usage', 'Usage']]} />

        {tab === 'requests' && (
          <div className="card tight">
            <h3 className="card-head">Credit requests</h3>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Who</th><th>Reason</th><th className="r">Credits</th><th>Status</th><th className="r">When</th></tr></thead>
                <tbody>
                  {ov.requests.map((r) => {
                    const [label, tone] = REQUEST_STATUS[r.status] ?? [r.status, '']
                    return (
                      <tr key={r.id}>
                        <td className="strong nowrap">{r.name}</td>
                        <td className="small muted" dir="auto">{r.reason}</td>
                        <td className="r num">{fmt(r.amount)}</td>
                        <td className="nowrap"><span className={`badge ${tone}`}>{label}</span></td>
                        <td className="r faint small num nowrap">{timeAgo(r.created_at)}</td>
                      </tr>
                    )
                  })}
                  {ov.requests.length === 0 && <tr><td colSpan={5} className="faint small">No requests from your team.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'people' && (
          <div className="card tight">
            <div className="col card-head" style={{ gap: 2 }}>
              <h3>Team</h3>
              <span className="faint small">The daily limit caps how much someone can spend in a day.</span>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Name</th><th style={{ width: 170 }}>Today</th><th className="r">Daily limit</th><th className="r">Balance</th></tr></thead>
                <tbody>
                  {ov.people.map((u) => {
                    const a = u.allowance
                    const cap = a.limit == null ? null : a.limit + a.extra
                    const pct = cap ? Math.min(100, (a.spent / cap) * 100) : 0
                    return (
                      <tr key={u.id}>
                        <td><div className="col" style={{ gap: 0 }}>
                          <span className="strong nowrap">{u.name}{u.role === 'leader' && <span className="badge" style={{ marginLeft: 6 }}>Leader</span>}{u.disabled && <span className="badge warn" style={{ marginLeft: 6 }}>Disabled</span>}</span>
                          <span className="faint small">{u.email}</span>
                        </div></td>
                        <td>
                          <div className="col" style={{ gap: 4 }}>
                            <span className="small num nowrap">{fmt(a.spent)}{cap != null ? ` / ${fmt(cap)}` : ''}</span>
                            {cap != null && <div className="meter"><i style={{ width: `${pct}%`, background: pct >= 100 ? 'var(--danger)' : pct > 80 ? 'var(--warn)' : undefined }} /></div>}
                          </div>
                        </td>
                        <td className="r">
                          {u.role === 'employee' && u.id !== me.user.id
                            ? <Limit key={String(a.limit)} value={a.limit} onSave={(n) => void setLimit(u.id, n)} />
                            : <span className="small num">{a.limit == null ? 'No limit' : fmt(a.limit)}</span>}
                        </td>
                        <td className="r num">{fmt(u.balance)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'usage' && <UsageReport report={ov.report} days={days} onDays={setDays} showCost={false} title="Who used what in your team" />}
      </>}
    </div>
  )
}
