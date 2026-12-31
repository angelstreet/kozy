// The first page of a home's own address (villa-miami.mykozy.online) is its booking website, not the app.
// A rewrite in vercel.json cannot do it: Vercel serves the app's index.html before it reads the rewrites.
export const config = { matcher: '/' };

export default function middleware(request: Request): Response | undefined {
  const url = new URL(request.url);
  if (!/^(?!www\.)[a-z0-9-]+\.mykozy\.online$/.test(url.hostname)) return undefined; // the app, as usual
  return new Response(null, { headers: { 'x-middleware-rewrite': new URL('/site.html', url).toString() } });
}
