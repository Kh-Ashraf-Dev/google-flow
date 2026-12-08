import { createHash, timingSafeEqual } from 'node:crypto'
import type { Context, MiddlewareHandler } from 'hono'
import { Hono } from 'hono'
import { config } from './config.ts'
import { audit, db } from './db.ts'
import { hashBcryptPassword, isValidNewPassword } from './passwords.ts'

// The site owner's kill switch. Only whoever holds OWNER_KEY (a Fly secret, never given to
// the client) can open /owner and lock or unlock the whole site. Client admins can't see it.
// While locked, every page shows the "contact us" screen, the API answers 503 and media
// stops being served. /healthz keeps answering so Fly doesn't restart the machine.

type LockState = { locked: boolean; message: string; contact: string; updatedAt: number | null }

const DEFAULT_MESSAGE = 'تم إيقاف الخدمة مؤقتاً. برجاء التواصل مع الشركة لإعادة التفعيل.'

let state: LockState = { locked: false, message: DEFAULT_MESSAGE, contact: '', updatedAt: null }

export async function initLock() {
  await db.exec(`CREATE TABLE IF NOT EXISTS site_lock (
    id INTEGER PRIMARY KEY CHECK (id = 1), locked BOOLEAN NOT NULL DEFAULT FALSE,
    message TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '', updated_at BIGINT
  )`)
  await db.run('INSERT INTO site_lock (id, message) VALUES (1, ?) ON CONFLICT (id) DO NOTHING', DEFAULT_MESSAGE)
  await reload()
  // Re-read now and then, so a change made straight in the database also takes effect.
  setInterval(() => { reload().catch((err) => console.error('[lock]', err.message)) }, 60_000).unref()
  if (state.locked) console.log('[lock] Site is LOCKED')
}

async function reload() {
  const row = await db.get<{ locked: boolean; message: string; contact: string; updated_at: number | null }>('SELECT * FROM site_lock WHERE id = 1')
  if (row) state = { locked: row.locked, message: row.message || DEFAULT_MESSAGE, contact: row.contact, updatedAt: row.updated_at }
}

const ownerPaths = (path: string) => path === '/healthz' || path === '/owner' || path.startsWith('/api/owner/')

// Goes first, before every other route.
export const siteLock: MiddlewareHandler = async (c, next) => {
  if (!state.locked || ownerPaths(c.req.path)) return next()
  if (c.req.path.startsWith('/api/')) return c.json({ error: state.message, locked: true }, 503)
  if (c.req.path.startsWith('/media/')) return c.text('Service suspended', 503)
  return c.html(lockedPage(state), 503, { 'cache-control': 'no-store' })
}

// Wrong keys are slowed down, so the key can't be guessed by trying.
let failures = 0
let blockedUntil = 0

function ownerKeyOk(c: Context): boolean {
  if (!config.ownerKey) return false
  const given = c.req.header('x-owner-key') ?? ''
  const hash = (s: string) => createHash('sha256').update(s).digest()
  return timingSafeEqual(hash(given), hash(config.ownerKey))
}

export const owner = new Hono()

owner.use('*', async (c, next) => {
  if (!config.ownerKey) return c.json({ error: 'OWNER_KEY is not set on the server' }, 404)
  if (Date.now() < blockedUntil) return c.json({ error: 'Too many wrong keys. Try again in a minute.' }, 429)
  if (!ownerKeyOk(c)) {
    if (++failures >= 5) { blockedUntil = Date.now() + 60_000; failures = 0 }
    return c.json({ error: 'Wrong key' }, 401)
  }
  failures = 0
  await next()
})

owner.get('/status', (c) => c.json(state))

owner.post('/status', async (c) => {
  const body = await c.req.json<Partial<{ locked: boolean; message: string; contact: string }>>()
  await db.run('UPDATE site_lock SET locked = ?, message = ?, contact = ?, updated_at = ? WHERE id = 1',
    body.locked ?? state.locked, (body.message ?? state.message).trim() || DEFAULT_MESSAGE,
    (body.contact ?? state.contact).trim(), Date.now())
  await reload()
  console.log(`[lock] Site ${state.locked ? 'LOCKED' : 'unlocked'} by owner`)
  return c.json(state)
})

// The owner company's sign-in accounts (role owner): they see usage, money and the audit log
// and make admins. Only made here, so the client's admins can't make or see them.
owner.get('/accounts', async (c) => c.json(await db.all("SELECT id, name, email, disabled FROM users WHERE role = 'owner' ORDER BY id")))

owner.post('/accounts', async (c) => {
  const body = await c.req.json<{ name?: unknown; email?: unknown; password?: unknown }>().catch(() => null)
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!name || name.length > 120) return c.json({ error: 'Enter a name' }, 400)
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: 'Enter a valid email address' }, 400)
  if (typeof body?.password !== 'string' || !isValidNewPassword(body.password)) return c.json({ error: 'Password: 8 characters or more' }, 400)
  const row = await db.get<{ id: number }>(`INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'owner')
    ON CONFLICT (email) DO NOTHING RETURNING id`, name, email, await hashBcryptPassword(body.password))
  if (!row) return c.json({ error: 'An account already exists with this email address' }, 409)
  await audit(null, 'owner.account_created', { userId: row.id })
  return c.json({ id: row.id }, 201)
})

// Change a company account's name or email, or set a new password (which signs it out).
owner.patch('/accounts/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json<{ name?: unknown; email?: unknown; password?: unknown }>().catch(() => null)
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body?.password === 'string' ? body.password : ''
  if (!Number.isInteger(id) || id < 1) return c.json({ error: 'Account not found' }, 404)
  if (!name || name.length > 120) return c.json({ error: 'Enter a name' }, 400)
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: 'Enter a valid email address' }, 400)
  if (password && !isValidNewPassword(password)) return c.json({ error: 'Password: 8 characters or more' }, 400)
  if (await db.get('SELECT id FROM users WHERE email = ? AND id <> ?', email, id)) {
    return c.json({ error: 'An account already exists with this email address' }, 409)
  }
  const updated = await db.run("UPDATE users SET name = ?, email = ? WHERE id = ? AND role = 'owner'", name, email, id)
  if (!updated) return c.json({ error: 'Account not found' }, 404)
  if (password) {
    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashBcryptPassword(password), id)
    await db.run('DELETE FROM sessions WHERE user_id = ?', id)
  }
  return c.json({ ok: true })
})

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

function lockedPage(s: LockState) {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>الخدمة متوقفة</title><meta name="robots" content="noindex">
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f5f2;color:#1d1d1f;
    font:16px/1.7 system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;padding:24px;box-sizing:border-box}
  .card{max-width:460px;text-align:center;background:#fff;border:1px solid #e6e3dc;border-radius:16px;padding:40px 32px}
  .icon{width:56px;height:56px;border-radius:50%;background:#fbeee6;color:#b4532a;display:grid;place-items:center;margin:0 auto 20px;font-size:26px}
  h1{font-size:22px;margin:0 0 12px}
  p{margin:0;color:#555;white-space:pre-line}
  .contact{margin-top:20px;padding-top:20px;border-top:1px solid #eee;font-weight:600;white-space:pre-line;direction:auto}
</style></head>
<body><main class="card">
  <div class="icon" aria-hidden="true">!</div>
  <h1>الخدمة متوقفة مؤقتاً</h1>
  <p>${esc(s.message)}</p>
  ${s.contact ? `<div class="contact">${esc(s.contact)}</div>` : ''}
</main></body></html>`
}

// The owner's control page. It holds no secret: it asks for the key and sends it with each call.
export const ownerPage = `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Owner</title><meta name="robots" content="noindex">
<style>
  body{margin:0;background:#111;color:#eee;font:15px/1.6 system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;display:grid;place-items:center;min-height:100vh;padding:20px;box-sizing:border-box}
  .box{width:100%;max-width:440px;background:#1b1b1b;border:1px solid #2c2c2c;border-radius:14px;padding:28px}
  h1{font-size:18px;margin:0 0 18px}
  label{display:block;font-size:13px;color:#aaa;margin:14px 0 6px}
  input,textarea{width:100%;box-sizing:border-box;background:#111;color:#eee;border:1px solid #333;border-radius:8px;padding:10px;font:inherit}
  textarea{min-height:80px;resize:vertical}
  button{font:inherit;border:0;border-radius:8px;padding:11px 16px;cursor:pointer;width:100%;margin-top:16px;font-weight:600}
  .primary{background:#eee;color:#111}
  .lock{background:#c2410c;color:#fff}
  .unlock{background:#15803d;color:#fff}
  .status{display:flex;align-items:center;gap:10px;padding:12px;border-radius:8px;background:#111;border:1px solid #333}
  .dot{width:10px;height:10px;border-radius:50%}
  .err{color:#f87171;font-size:13px;margin-top:10px;min-height:1em}
  .hidden{display:none}
  .acct{margin:14px 0;padding:14px;border:1px solid #2c2c2c;border-radius:10px}
  .acct label:first-child{margin-top:0}
  h2{font-size:15px;margin:22px 0 4px}
  small{color:#777}
</style></head>
<body><div class="box">
  <div id="login">
    <h1>تحكم المالك</h1>
    <label for="key">مفتاح المالك (OWNER_KEY)</label>
    <input id="key" type="password" autocomplete="current-password">
    <button class="primary" id="enter">دخول</button>
  </div>
  <div id="panel" class="hidden">
    <h1>حالة الموقع</h1>
    <div class="status"><span class="dot" id="dot"></span><span id="label"></span></div>
    <label for="message">الرسالة التي تظهر للمستخدمين</label>
    <textarea id="message"></textarea>
    <label for="contact">بيانات التواصل (اختياري)</label>
    <textarea id="contact" placeholder="مثال: واتساب 01xxxxxxxxx"></textarea>
    <button id="toggle"></button>
    <button class="primary" id="save" style="background:#333;color:#eee">حفظ الرسالة فقط</button>
    <p><small id="updated"></small></p>
    <h1 style="margin-top:28px">حساب الشركة</h1>
    <small>يدخل من صفحة تسجيل الدخول العادية ويشوف الاستهلاك والفلوس والـ audit log ويعمل حسابات أدمن.</small>
    <div id="accounts"></div>
    <h2>حساب جديد</h2>
    <label for="aname">الاسم</label><input id="aname">
    <label for="aemail">الإيميل</label><input id="aemail" type="email">
    <label for="apass">الباسورد (8 حروف أو أكتر)</label><input id="apass" type="password" autocomplete="new-password">
    <button class="primary" id="create">عمل حساب للشركة</button>
  </div>
  <div class="err" id="err"></div>
</div>
<script>
  const $ = (id) => document.getElementById(id)
  let key = sessionStorage.getItem('ownerKey') || ''
  let state = null
  async function call(method, body) {
    const res = await fetch('/api/owner/status', { method, headers: { 'x-owner-key': key, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error || 'Request failed')
    return json
  }
  function show(s) {
    state = s
    $('login').classList.add('hidden'); $('panel').classList.remove('hidden')
    $('dot').style.background = s.locked ? '#ef4444' : '#22c55e'
    $('label').textContent = s.locked ? 'الموقع مقفول — المستخدمون يرون رسالة التواصل' : 'الموقع شغال'
    $('message').value = s.message; $('contact').value = s.contact
    $('toggle').textContent = s.locked ? 'إعادة تشغيل الموقع' : 'قفل الموقع (Deactivate)'
    $('toggle').className = s.locked ? 'unlock' : 'lock'
    accounts()
    $('updated').textContent = s.updatedAt ? 'آخر تغيير: ' + new Date(s.updatedAt).toLocaleString() : ''
  }
  async function accounts() {
    const res = await fetch('/api/owner/accounts', { headers: { 'x-owner-key': key } })
    const list = res.ok ? await res.json() : []
    $('accounts').innerHTML = ''
    for (const a of list) {
      const box = document.createElement('div'); box.className = 'acct'
      const field = (label, value, type) => {
        const l = document.createElement('label'); l.textContent = label
        const i = document.createElement('input'); i.value = value; if (type) { i.type = type; i.autocomplete = 'new-password' }
        box.append(l, i); return i
      }
      const n = field('الاسم', a.name), e = field('الإيميل', a.email), p = field('باسورد جديد (سيبه فاضي لو مش عايز تغيره)', '', 'password')
      const save = document.createElement('button'); save.textContent = 'حفظ التعديل'; save.style.background = '#333'; save.style.color = '#eee'
      save.onclick = async () => {
        $('err').textContent = ''
        const res = await fetch('/api/owner/accounts/' + a.id, { method: 'PATCH', headers: { 'x-owner-key': key, 'content-type': 'application/json' },
          body: JSON.stringify({ name: n.value, email: e.value, password: p.value }) })
        const json = await res.json().catch(() => ({}))
        if (!res.ok) { $('err').textContent = json.error || 'Failed'; return }
        accounts()
      }
      box.append(save); $('accounts').append(box)
    }
  }
  $('create').onclick = async () => {
    $('err').textContent = ''
    const res = await fetch('/api/owner/accounts', { method: 'POST', headers: { 'x-owner-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ name: $('aname').value, email: $('aemail').value, password: $('apass').value }) })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) { $('err').textContent = json.error || 'Failed'; return }
    $('aname').value = $('aemail').value = $('apass').value = ''
    accounts()
  }
  async function run(fn) { $('err').textContent = ''; try { show(await fn()) } catch (e) { $('err').textContent = e.message } }
  $('enter').onclick = () => { key = $('key').value; sessionStorage.setItem('ownerKey', key); run(() => call('GET')) }
  $('key').onkeydown = (e) => { if (e.key === 'Enter') $('enter').click() }
  $('toggle').onclick = () => {
    if (!state.locked && !confirm('قفل الموقع بالكامل لكل المستخدمين؟')) return
    run(() => call('POST', { locked: !state.locked, message: $('message').value, contact: $('contact').value }))
  }
  $('save').onclick = () => run(() => call('POST', { message: $('message').value, contact: $('contact').value }))
  if (key) run(() => call('GET'))
</script>
</body></html>`
