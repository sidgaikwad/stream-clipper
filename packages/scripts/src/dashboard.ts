// Runs the API and the web app side by side on the ports their public URLs in .env name, with no portless proxy. `bun run dev` wants either the proxy or the default 3000 and 4000, so this is the way to run the dashboard beside another project that already holds those. Runs from the repo root (cwd), where Bun has already loaded .env.

// The port a public URL names, or the fallback when the URL is missing, unreadable, or leaves the port implicit.
export function portOf(url: string | undefined, fallback: number): number {
  if (!url) return fallback
  try {
    const { port } = new URL(url)
    return port ? Number(port) : fallback
  } catch {
    return fallback
  }
}

if (import.meta.main) {
  const apiPort = portOf(process.env.HONO_APP_URL, 4000)
  const webPort = portOf(process.env.NEXT_PUBLIC_APP_URL, 3000)

  // Both apps reach the shared packages through their built dist, the same step turbo runs ahead of `dev`.
  const build = Bun.spawnSync(["bunx", "turbo", "run", "build", "--filter=./packages/*"], {
    stdio: ["inherit", "inherit", "inherit"],
  })
  if (build.exitCode !== 0) process.exit(build.exitCode ?? 1)

  // PORTLESS_URL would make the web launcher rewrite the URLs to proxy hosts, and PORT must differ per app.
  const { PORT: _port, PORTLESS_URL: _portlessUrl, ...env } = process.env
  const run = (cwd: string, port: number, cmd: string[]) =>
    Bun.spawn(cmd, {
      cwd,
      env: { ...env, PORT: String(port) },
      stdio: ["inherit", "inherit", "inherit"],
    })

  const children = [
    run("api/hono", apiPort, ["bun", "src/index.ts"]),
    run("web/next", webPort, ["bun", "run", "dev:app"]),
  ]
  const stop = () => {
    for (const child of children) child.kill()
  }
  process.on("SIGINT", stop)
  process.on("SIGTERM", stop)

  const web = process.env.NEXT_PUBLIC_APP_URL || `http://localhost:${webPort}`
  console.log(`dashboard: ${web}/dashboard (web on :${webPort}, api on :${apiPort})`)

  // One app without the other is no dashboard, so the first exit takes the other down with it.
  const code = await Promise.race(children.map((child) => child.exited))
  stop()
  process.exit(code ?? 1)
}
