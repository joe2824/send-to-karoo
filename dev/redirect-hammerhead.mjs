// Loaded with `node --import` before `trek-plugin dev` starts, so it runs before dev's egress
// guard: the plugin still asks for api.hammerhead.io, and the call goes to the local stand-in.
const realFetch = globalThis.fetch;
const stub = `http://127.0.0.1:${process.env.STUB_PORT || 4318}`;

globalThis.fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return realFetch(url.replace('https://api.hammerhead.io', stub), init);
};
