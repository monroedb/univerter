// The service worker's offline fallback: an empty, client-rendered page. Served at any URL that isn't cached, it
// boots the client router, which renders the route for the real URL (every tool page works offline this way).
export const ssr = false;
export const prerender = true;
