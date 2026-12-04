import { env } from "@packages/env/api-hono"

declare global {
  var connectStates: Map<string, Map<string, { expiresAt: number; userId: string }>> | undefined
}

// Long enough to finish signing in, short enough that a leaked link is soon useless.
const STATE_TTL_MS = 10 * 60_000

// The random value an OAuth round trip carries, tied to the person who started it. The callback carries no session of its own that can be trusted, so this is what says whose account it is. One store per service, kept on the global so a hot reload keeps the links in flight.
export const connectStates = (service: string) => {
  const stores = (globalThis.connectStates ??= new Map())
  let states = stores.get(service)
  if (!states) {
    states = new Map()
    stores.set(service, states)
  }
  const store = states
  return {
    start: (userId: string) => {
      const now = Date.now()
      for (const [key, entry] of store) if (entry.expiresAt < now) store.delete(key)
      const state = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")
      store.set(state, { expiresAt: now + STATE_TTL_MS, userId })
      return state
    },
    // One use only, so a callback cannot be replayed.
    take: (state: string) => {
      const entry = store.get(state)
      store.delete(state)
      return entry && entry.expiresAt >= Date.now() ? entry.userId : null
    },
  }
}

// Where a callback sends the browser back to: the Shorts page of the web app, which is the first trusted origin.
export const shortsPage = (params: Record<string, string>) => {
  const url = new URL("/dashboard/shorts", env.HONO_TRUSTED_ORIGINS[0])
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  return url.toString()
}
