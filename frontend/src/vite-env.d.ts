/// <reference types="vite/client" />

/** The API (backend/src/index.ts), made to run in the browser by demo-backend.ts. */
declare module 'virtual:kozy-backend' {
  const app: { fetch(request: Request): Response | Promise<Response> };
  export default app;
}
