import { Router, json, error } from './lib/http.js';
import { currentPerson, devMode } from './auth.js';
import { modules } from './modules/index.js';

const router = new Router();
for (const mod of modules) mod.register(router);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const person = await currentPerson(request, env).catch((e) => (console.error(e), null));
    if (!person) return error('Not signed in, or this Google account has no access to the hub', 401);

    if (url.pathname === '/api/me') {
      const out = { person, dev: devMode(env) };
      // The "View as" switch only exists on your computer.
      if (out.dev) out.people = (await env.DB.prepare('SELECT email, name, role FROM people WHERE active = 1 ORDER BY name').all()).results;
      return json(out);
    }

    const found = router.match(request.method, url.pathname);
    if (!found) return error('Not found', 404);
    try {
      return await found.handler({ request, env, url, params: found.params, person });
    } catch (e) {
      if (e.status) return error(e.message, e.status);
      console.error(e);
      return error(e.message || 'Server error', 500);
    }
  },
};
