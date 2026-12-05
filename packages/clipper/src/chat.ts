export type ChatMessage = {
  at: number
  text: string
  user: string
}

const PRIVMSG = /^(?:@\S+ )?:(\w+)!\S+ PRIVMSG #\w+ :(.*)$/

export const parseTwitchChatLine = (line: string, at: number): ChatMessage | null => {
  const match = PRIVMSG.exec(line)
  return match ? { at, text: match[2]!, user: match[1]! } : null
}

// Twitch's own notice that a raid has arrived, which comes before the raiders' messages flood in.
export const isTwitchRaidLine = (line: string) =>
  /^@\S*\bmsg-id=raid\b\S* :tmi\.twitch\.tv USERNOTICE #\w+/.test(line)

export const connectTwitchChat = (
  channel: string,
  onMessage: (message: ChatMessage) => void,
  onRaid?: (at: number) => void,
) => {
  let socket: WebSocket | undefined
  let stopped = false

  const open = () => {
    socket = new WebSocket("wss://irc-ws.chat.twitch.tv:443")
    socket.addEventListener("open", () => {
      // Tags and commands are what carry the raid notice; a chat line with tags still parses the same.
      socket!.send("CAP REQ :twitch.tv/tags twitch.tv/commands")
      socket!.send("PASS SCHMOOPIIE")
      socket!.send(`NICK justinfan${Math.floor(10_000 + Math.random() * 80_000)}`)
      socket!.send(`JOIN #${channel.toLowerCase()}`)
    })
    socket.addEventListener("message", (event) => {
      const at = Date.now()
      for (const line of String(event.data).split("\r\n")) {
        if (line.startsWith("PING")) socket!.send(line.replace("PING", "PONG"))
        const message = parseTwitchChatLine(line, at)
        if (message) onMessage(message)
        else if (onRaid && isTwitchRaidLine(line)) onRaid(at)
      }
    })
    socket.addEventListener("close", () => {
      if (!stopped) setTimeout(open, 5_000)
    })
  }

  open()
  return () => {
    stopped = true
    socket?.close()
  }
}
