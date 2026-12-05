import { z } from "zod"

// Where a streamer's camera sits, as fractions of the frame from its top left corner: at least 5% each way and inside the frame. Sent with a facecam render, and saved on the channel.
export const facecamSchema = z
  .object({
    height: z.number().min(0.05).max(1),
    width: z.number().min(0.05).max(1),
    x: z.number().min(0).max(0.95),
    y: z.number().min(0).max(0.95),
  })
  .refine((box) => box.x + box.width <= 1.001 && box.y + box.height <= 1.001, {
    message: "The box must sit inside the frame.",
  })
  .meta({ example: { height: 0.32, width: 0.26, x: 0.72, y: 0.65 } })
