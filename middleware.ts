// The first page of a home's own address (villa-miami.mykozy.online) is its booking website, not the app.
// A rewrite in vercel.json cannot do it: Vercel serves the app's index.html before it reads the rewrites.
export const config = { matcher: '/' };

export default function middleware(request: Request): Response | undefined {
  const url = new URL(request.url);
  const homes = (process.env.KOZY_SITE_HOSTS || '').split(',').map((h) => h.trim()); // same list as backend/src/sites/requests.ts
  if (!homes.includes(url.hostname)) return undefined; // the app, as usual
  return new Response(null, { headers: { 'x-middleware-rewrite': new URL('/site.html', url).toString() } });
}
