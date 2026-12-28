// The hosted Worker. Cloudflare serves the app's files itself; this code runs
// only for the paths in wrangler.jsonc's `run_worker_first`.
import { mapsApi } from './maps.js';

export { SaveBudget } from './budget.js';

export default {
  async fetch(request, env, ctx) {
    if (/^\/api\/maps(\/|$)/.test(new URL(request.url).pathname)) return mapsApi(request, env, (promise) => ctx.waitUntil(promise));
    return env.ASSETS.fetch(request);
  }
};
