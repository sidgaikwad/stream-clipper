import { serve, upgradeWebSocket as nodeUpgradeWebSocket } from "@hono/node-server"
import { env } from "@packages/env/api-hono"
import type { Hono } from "hono"
import { upgradeWebSocket as bunUpgradeWebSocket, websocket } from "hono/bun"
import { WebSocketServer } from "ws"

// On Vercel we serve WebSockets through the Node adapter (@hono/node-server + ws), the setup Vercel documents for Hono; everywhere else (local, Docker/self-host) Bun.serve() owns the socket via hono/bun.
const onVercel = process.env.VERCEL === "1"

// Both adapters accept the same handler factory; the cast collapses their otherwise non-unionable signatures to one callable type. Registered on a route in index.ts.
export const upgradeWebSocket = onVercel
  ? (nodeUpgradeWebSocket as typeof bunUpgradeWebSocket)
  : bunUpgradeWebSocket

// Bun closes a request that sends nothing for 10s by default, which cut off handlers that wait on the Claude CLI (the Short copy and voiceover writers) and surfaced as a network error; 255 is Bun's maximum.
export const IDLE_TIMEOUT_SECONDS = 255

// On Vercel, return the Node http.Server so the platform drives all traffic including the WebSocket upgrade; elsewhere return the Bun.serve() shape so Bun owns fetch + the socket. Both honor process.env.PORT when set (Vercel, or portless assigning a dev port), else HONO_PORT.
export const createServer = (app: Hono) => {
  const port = process.env.PORT ? Number(process.env.PORT) : env.HONO_PORT
  return onVercel
    ? serve({
        fetch: app.fetch,
        port,
        websocket: { server: new WebSocketServer({ noServer: true }) },
      })
    : {
        fetch: app.fetch,
        idleTimeout: IDLE_TIMEOUT_SECONDS,
        port,
        websocket,
      }
}
