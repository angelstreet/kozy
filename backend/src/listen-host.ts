// Without CLERK_SECRET_KEY the API has no sign-in (dev mode), so it must not be reachable from the network.
// HOST is honoured only when sign-in is on; undefined keeps the Node default (all interfaces).
export function listenHost(env: NodeJS.ProcessEnv): string | undefined {
  if (!env.CLERK_SECRET_KEY) return '127.0.0.1';
  return env.HOST || undefined;
}
