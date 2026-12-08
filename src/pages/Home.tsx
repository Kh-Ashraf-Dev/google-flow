// Home: every project, newest activity first. A project keeps its own media, scenes and collections.
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { Navigate } from '../App.tsx'
import { api, timeAgo, type Project } from '../api.ts'

const DAY = 24 * 60 * 60 * 1000

export function Home({ navigate }: { navigate: Navigate }) {
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [deleted, setDeleted] = useState<Project[]>([])
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState<number | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<Project[]>('/projects').then(setProjects).catch((err: Error) => { setProjects([]); setError(err.message) })
    api<Project[]>('/projects/deleted').then(setDeleted).catch(() => setDeleted([]))
  }, [])

  // One click makes the project; it opens with its name selected, ready to type over.
  async function create(event?: FormEvent) {
    event?.preventDefault()
    if (creating) return
    setCreating(true)
    setError('')
    try {
      const project = await api<Project>('/projects', { name: name.trim() || 'Untitled project' })
      navigate(`/project/${project.id}?new=1`)
    } catch (err) {
      setError((err as Error).message)
      setCreating(false)
    }
  }

  async function rename(project: Project, value: string) {
    setRenaming(null)
    const next = value.trim()
    if (!next || next === project.name) return
    try {
      const updated = await api<Project>(`/projects/${project.id}`, { name: next }, 'PATCH')
      setProjects((list) => list && list.map((item) => item.id === project.id ? updated : item))
    } catch (err) {
      setError((err as Error).message)
    }
  }

  async function remove(project: Project) {
    if (busy !== null) return
    if (!window.confirm(`Delete “${project.name}”?\n\nIt moves to Recently deleted. You can restore it for 30 days; after that its images, videos and scenes are removed for good.\n\nحذف المشروع؟ تقدر ترجّعه خلال 30 يوم، وبعدها يتمسح نهائياً.`)) return
    setBusy(project.id)
    setError('')
    try {
      await api(`/projects/${project.id}`, undefined, 'DELETE')
      setProjects((list) => list && list.filter((item) => item.id !== project.id))
      const now = Date.now()
      setDeleted((list) => [{ ...project, deletedAt: now, purgeAt: now + 30 * DAY }, ...list])
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function restore(project: Project) {
    if (busy !== null) return
    setBusy(project.id)
    setError('')
    try {
      const restored = await api<Project>(`/projects/${project.id}/restore`, {})
      setDeleted((list) => list.filter((item) => item.id !== project.id))
      setProjects((list) => [restored, ...(list ?? [])])
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const cover = (project: Project) => (
    <div className="project-cover">
      {project.cover?.mime.startsWith('video/') ? <video src={`${project.cover.url}#t=0.5`} muted preload="metadata" />
        : project.cover ? <img src={project.cover.url} alt="" />
        : <span className="faint small">Empty project</span>}
    </div>
  )

  return (
    <main className="home">
      <div className="home-head">
        <div className="col home-title">
          <h1>Projects</h1>
          <span className="muted">Each project keeps its own images, videos, scenes and collections · كل مشروع ليه صوره وفيديوهاته</span>
        </div>
        <form className="home-create" onSubmit={create}>
          <input className="input" aria-label="New project name" placeholder="Name (optional) · اسم المشروع" maxLength={80} dir="auto"
            value={name} onChange={(event) => setName(event.target.value)} />
          <button className="btn" disabled={creating}>{creating ? 'Creating…' : '＋ New project'}</button>
        </form>
      </div>
      {error && <div className="error-text" role="alert">{error}</div>}
      {projects === null ? <div className="empty">Loading…</div>
        : (
          <div className="project-grid">
            <button className="project-card project-new" disabled={creating} onClick={() => create()}>
              <span className="project-new-plus" aria-hidden="true">＋</span>
              <b>New project</b>
              <span className="faint small">مشروع جديد</span>
            </button>
            {projects.map((project) => (
              <div className="project-card" key={project.id}>
                <button className="project-open" onClick={() => navigate(`/project/${project.id}`)} aria-label={`Open ${project.name}`}>
                  {cover(project)}
                </button>
                <div className="project-meta">
                  {renaming === project.id ? (
                    <input className="input project-rename" aria-label="Project name" maxLength={80} dir="auto" autoFocus defaultValue={project.name}
                      onBlur={(event) => rename(project, event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur()
                        if (event.key === 'Escape') setRenaming(null)
                      }} />
                  ) : (
                    <div className="row">
                      <b className="project-name" dir="auto">{project.name}</b>
                      <div className="spacer" />
                      <button className="btn sm ghost" onClick={() => setRenaming(project.id)}>Rename</button>
                      <button className="btn sm ghost project-delete" disabled={busy !== null} title="Delete project" aria-label={`Delete ${project.name}`}
                        onClick={() => remove(project)}>
                        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                        </svg>
                      </button>
                    </div>
                  )}
                  <span className="faint small num">{project.items} item{project.items === 1 ? '' : 's'} · {timeAgo(project.updatedAt)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      {deleted.length > 0 && (
        <details className="home-deleted">
          <summary>Recently deleted · المحذوفة مؤخراً ({deleted.length})</summary>
          <p className="faint small">Deleted projects are kept for 30 days, then removed for good.</p>
          <div className="project-grid">
            {deleted.map((project) => {
              const days = Math.max(0, Math.ceil(((project.purgeAt ?? 0) - Date.now()) / DAY))
              return (
                <div className="project-card deleted" key={project.id}>
                  {cover(project)}
                  <div className="project-meta">
                    <div className="row">
                      <b className="project-name" dir="auto">{project.name}</b>
                      <div className="spacer" />
                      <button className="btn sm secondary" disabled={busy !== null} onClick={() => restore(project)}>
                        {busy === project.id ? 'Restoring…' : 'Restore'}
                      </button>
                    </div>
                    <span className="faint small num">
                      {project.items} item{project.items === 1 ? '' : 's'} · {days <= 1 ? 'removed for good within a day' : `removed for good in ${days} days`}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </details>
      )}
    </main>
  )
}
