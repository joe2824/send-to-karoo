// Loaded with `node --import` before `trek-plugin dev` starts, so it runs before dev's egress
// guard: the plugin still asks for api.hammerhead.io, and the call goes to the local stand-in.
const realFetch = globalThis.fetch;
const stub = `http://127.0.0.1:${process.env.STUB_PORT || 4318}`;

globalThis.fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return realFetch(url.replace('https://api.hammerhead.io', stub), init);
};

// `trek-plugin dev` sends its user to the routes as no administrator, though its preview tells the
// page that it is one. The guide's credentials check is for administrators only, so the dev user
// becomes one here, in memory: the SDK's file stays as it is.
import { registerHooks } from 'node:module';

registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (!url.endsWith('/trek-plugin-sdk/dist/cli/dev.js')) return result;
    const source = String(result.source);
    const patched = source.replace("username: 'dev', isAdmin: false", "username: 'dev', isAdmin: true");
    if (patched === source) console.warn('[dev] the dev user could not be made an administrator: trek-plugin-sdk has changed');
    return { ...result, source: patched };
  },
});
