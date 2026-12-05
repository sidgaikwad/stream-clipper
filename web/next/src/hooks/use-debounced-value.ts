import * as React from "react"

// The value once it has stopped changing for a moment, so a search box asks the API once per pause rather than once per key.
export function useDebouncedValue<T>(value: T, delayMs = 250) {
  const [settled, setSettled] = React.useState(value)

  React.useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])

  return settled
}
