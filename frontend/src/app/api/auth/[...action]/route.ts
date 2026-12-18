import { neon } from '@neondatabase/serverless';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function db() {
  if (!process.env.DATABASE_URL) throw new Error('Database not configured');
  return neon(process.env.DATABASE_URL);
}
function response(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}
function failure(message: string, status: number) {
  return response({ success: false, message }, status);
}
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, 64, (err, key) => err ? reject(err) : resolve(key)));
}
async function verify(password: string, stored: string) {
  const [salt, hash] = stored.split(':');
  if (!/^[a-f0-9]{32}$/.test(salt || '') || !/^[a-f0-9]{128}$/.test(hash || '')) return false;
  const derived = await derive(password, salt);
  return timingSafeEqual(derived, Buffer.from(hash, 'hex'));
}
type UserRow = { id: string; username: string; email: string; name: string; role: string; status: string; created_at: string; updated_at: string; password_hash?: string; must_change_password: boolean };
function user(row: UserRow) {
  return { _id: row.id, name: row.name, email: row.email, role: row.role, status: row.status,
    permissions: [], createdAt: row.created_at, updatedAt: row.updated_at,
    sessionTimeoutMinutes: 30, orgTimeZone: 'Asia/Kolkata', mustChangePassword: row.must_change_password, onboardingRequired: false, approvalPending: false };
}
function bearer(req: NextRequest) {
  const token = req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
  return token ? digest(token) : null;
}
async function authenticate(req: NextRequest) {
  const tokenHash = bearer(req);
  if (!tokenHash) return null;
  const sql = db();
  const rows = await sql`WITH touched AS (
    UPDATE karyam_sessions SET last_seen_at = now()
    WHERE token_hash = ${tokenHash} AND expires_at > now() AND last_seen_at > now() - interval '30 minutes'
    RETURNING user_id
  ) SELECT u.id,u.username,u.email,u.name,u.role,u.status,u.created_at,u.updated_at,u.must_change_password
      FROM karyam_users u JOIN touched t ON t.user_id = u.id WHERE u.status = 'active'`;
  return rows[0] ? user(rows[0] as UserRow) : null;
}
async function login(req: NextRequest) {
  if (!req.headers.get('content-type')?.includes('application/json')) return failure('Invalid request', 415);
  const body = await req.json().catch(() => null);
  const identifier = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!identifier || identifier.length > 254 || !password || password.length > 256) return failure('Invalid credentials', 401);
  const sql = db();
  const ip = req.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const key = digest(ip);
  const attempts = await sql`INSERT INTO karyam_login_attempts(attempt_key) VALUES (${key})
    ON CONFLICT(attempt_key) DO UPDATE SET
      attempts = CASE WHEN karyam_login_attempts.window_start < now() - interval '15 minutes' THEN 1 ELSE karyam_login_attempts.attempts + 1 END,
      window_start = CASE WHEN karyam_login_attempts.window_start < now() - interval '15 minutes' THEN now() ELSE karyam_login_attempts.window_start END
    RETURNING attempts`;
  if (Number(attempts[0]?.attempts) > 10) return failure('Too many attempts. Try again in 15 minutes.', 429);
  const rows = await sql`SELECT id,username,email,name,role,status,password_hash,created_at,updated_at,must_change_password FROM karyam_users
    WHERE username = ${identifier} OR email = ${identifier} LIMIT 1`;
  const row = rows[0] as UserRow | undefined;
  const dummy = '00000000000000000000000000000000:' + '0'.repeat(128);
  const valid = await verify(password, row?.password_hash || dummy);
  if (!valid || !row || row.status !== 'active') return failure('Invalid credentials', 401);
  const token = randomBytes(32).toString('hex');
  await sql`INSERT INTO karyam_sessions(token_hash,user_id,expires_at) VALUES (${digest(token)},${row.id},now() + interval '24 hours')`;
  return response({ success: true, token, user: user(row) });
}
type Context = { params: Promise<{ action: string[] }> };
export async function GET(req: NextRequest, context: Context) {
  const action = (await context.params).action.join('/');
  try {
    if (action === 'initial-setup') return response({ success: true, isInitialSetup: false });
    if (action === 'password-policy') return response({ level: 'high', minLength: 12, description: 'Use at least 12 characters, uppercase and lowercase letters, a number and a symbol.', allowPasswordReset: false });
    if (action === 'users') {
      const current = await authenticate(req);
      if (!current || current.role !== 'root' || current.mustChangePassword) return failure('Unauthorized', 403);
      const sql = db();
      const rows = await sql`SELECT id,username,email,name,role,status,created_at,updated_at,must_change_password FROM karyam_users ORDER BY created_at`;
      return response({success:true,users:rows.map(row=>({...user(row as UserRow),roles:[]}))});
    }
    if (action === 'me' || action === 'check') {
      const current = await authenticate(req);
      return current ? response({ success: true, user: current }) : failure('Unauthorized', 401);
    }
    return failure('This module is not migrated yet', 501);
  } catch { return failure('Authentication service unavailable', 503); }
}
export async function POST(req: NextRequest, context: Context) {
  const action = (await context.params).action.join('/');
  try {
    if (action === 'login') return await login(req);
    if (action === 'logout') {
      const tokenHash = bearer(req);
      if (tokenHash) { const sql = db(); await sql`DELETE FROM karyam_sessions WHERE token_hash = ${tokenHash}`; }
      return response({ success: true });
    }
    if (action === 'initial-setup' || action === 'register' || action === 'signup') return failure('Account creation is disabled during database migration', 403);
    return failure('This module is not migrated yet', 501);
  } catch { return failure('Authentication service unavailable', 503); }
}

export async function PATCH(req: NextRequest, context: Context) {
  const action = (await context.params).action;
  if (action.length !== 3 || action[0] !== 'users' || action[2] !== 'password') return failure('This module is not migrated yet', 501);
  try {
    const current = await authenticate(req);
    if (!current || current._id !== action[1]) return failure('Unauthorized', 401);
    const body = await req.json().catch(() => null);
    const oldPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    const nextPassword = typeof body?.password === 'string' ? body.password : '';
    if (!oldPassword || oldPassword.length > 256 || nextPassword.length < 12 || nextPassword.length > 256 ||
       !(/[a-z]/.test(nextPassword) && /[A-Z]/.test(nextPassword) && /[0-9]/.test(nextPassword) && /[^A-Za-z0-9]/.test(nextPassword)) ||
       oldPassword === nextPassword) return failure('Choose a different strong password of at least 12 characters.', 400);
    const sql = db();
    const rows = await sql`SELECT password_hash FROM karyam_users WHERE id = ${current._id}`;
    const previous = rows[0]?.password_hash;
    if (typeof previous !== 'string' || !await verify(oldPassword, previous)) return failure('Current password is incorrect', 403);
    const salt = randomBytes(16).toString('hex');
    const hashed = salt + ':' + (await derive(nextPassword, salt)).toString('hex');
    const changed = await sql`WITH updated AS (
      UPDATE karyam_users SET password_hash = ${hashed}, must_change_password = false, updated_at = now()
      WHERE id = ${current._id} AND password_hash = ${previous} RETURNING id
    ), revoked AS (
      DELETE FROM karyam_sessions WHERE user_id IN (SELECT id FROM updated)
    ) SELECT id FROM updated`;
    if (!changed.length) return failure('Password changed elsewhere; sign in again.', 409);
    return response({ success: true });
  } catch { return failure('Authentication service unavailable', 503); }
}
