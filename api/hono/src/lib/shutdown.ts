declare global {
  var shutdownHooks: Set<() => void> | undefined
}

// Work to stop before the process exits: the recorder and a running VOD job own child processes, and a plain kill would orphan them. The signal handlers are installed with the first hook, so a deployment that never records keeps the runtime's own signal handling. Kept on the global so a hot reload adds to the same set instead of installing a second pair of handlers.
export const onShutdown = (hook: () => void) => {
  if (!globalThis.shutdownHooks) {
    const hooks = (globalThis.shutdownHooks = new Set<() => void>())
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
        for (const run of hooks) run()
        process.exit(0)
      })
    }
  }
  globalThis.shutdownHooks.add(hook)
}
