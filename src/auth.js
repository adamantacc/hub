// Who is signed in, and what they may see.
//
// Online: Cloudflare Access sits in front of the hub and only lets Adamant Google
// accounts through. Access adds a signed token to every request; we verify it here
// (vars ACCESS_TEAM_DOMAIN and ACCESS_AUD) and look the email up in the people table.
//
// On your computer: DEV_MODE=1 (in .dev.vars). There is no Google sign-in locally, so a
// "View as" switch picks which person to pretend to be. It never works online.

const enc = new TextEncoder();

// Sections a person can be given. Owner and admin always get all of them, plus Settings.
export const SECTIONS = [
  { key: 'clients', label: 'Clients', hint: 'Client list and client pages' },
  { key: 'monitoring', label: 'Fees and business', hint: 'Client fees, file imports, business overview, team, price list' },
  { key: 'subcontractors', label: 'Subcontractors', hint: 'SUB form' },
];

const b64urlToBytes = (s) => {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};
const b64urlToJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
const cookie = (request, name) =>
  (request.headers.get('cookie') || '').match(new RegExp(`(?:^|; )${name}=([^;]+)`))?.[1];

let certCache = { keys: null, at: 0 };
async function accessKeys(team) {
  if (certCache.keys && Date.now() - certCache.at < 3600e3) return certCache.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error('Could not load Access certificates');
  certCache = { keys: (await res.json()).keys, at: Date.now() };
  return certCache.keys;
}

async function accessEmail(request, env) {
  const team = env.ACCESS_TEAM_DOMAIN.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const token = request.headers.get('cf-access-jwt-assertion') || cookie(request, 'CF_Authorization');
  if (!token) return null;
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) return null;
  const header = b64urlToJson(h);
  const payload = b64urlToJson(p);
  const jwk = (await accessKeys(team)).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(s), enc.encode(`${h}.${p}`));
  if (!ok) return null;
  if (![].concat(payload.aud).includes(env.ACCESS_AUD)) return null;
  if (payload.exp < Date.now() / 1000 || payload.iss !== `https://${team}`) return null;
  return (payload.email || '').toLowerCase() || null;
}

// Access is on when both values are set; .dev.vars sets them to 'off' on your computer.
const accessOn = (env) => !!(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD && env.ACCESS_AUD !== 'off' && env.ACCESS_TEAM_DOMAIN !== 'off');
export const devMode = (env) => env.DEV_MODE === '1' && !accessOn(env);

/** Returns the signed-in person { email, name, role, sections[] } or null. */
export async function currentPerson(request, env) {
  let email = null;
  if (accessOn(env)) email = await accessEmail(request, env);
  else if (devMode(env)) {
    email = decodeURIComponent(cookie(request, 'view_as') || '');
    // No choice yet, or the chosen person no longer exists: the admin (the person running the hub locally), else the owner.
    const known = email && (await env.DB.prepare('SELECT 1 FROM people WHERE email = ? AND active = 1').bind(email).first());
    if (!known) {
      const first = await env.DB.prepare("SELECT email FROM people WHERE role IN ('admin', 'owner') AND active = 1 ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END LIMIT 1").first();
      email = first?.email;
    }
  }
  if (!email) return null;
  const row = await env.DB.prepare('SELECT * FROM people WHERE email = ? AND active = 1').bind(email).first();
  if (!row) return null;
  const full = row.role === 'owner' || row.role === 'admin';
  return {
    email: row.email,
    name: row.name,
    role: row.role,
    sections: full ? [...SECTIONS.map((s) => s.key), 'settings'] : JSON.parse(row.sections || '[]'),
  };
}

export const can = (person, section) => !!person?.sections.includes(section);

export class Forbidden extends Error {
  constructor(msg = 'You don’t have access to this') { super(msg); this.status = 403; }
}
export function need(person, section) {
  if (!can(person, section)) throw new Forbidden();
}
