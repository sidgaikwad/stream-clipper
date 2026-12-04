import { createEnv } from "@t3-oss/env-core"
import { z } from "zod"

import "@/load-dotenv"
import { NODE_ENV } from "@/lib/constants"
import { polyfillServer } from "@/lib/polyfill"

export const env = createEnv({
  server: {
    NODE_ENV,
    AGENT_SIGNIN_ENABLED: z.stringbool().default(false),
    CLIPS_DIR: z.string().optional(),
    HONO_APP_URL: z.url(),
    HONO_PORT: z.coerce.number().default(4000),
    HONO_RATE_LIMIT: z.coerce.number().default(60),
    HONO_RATE_LIMIT_WINDOW_MS: z.coerce.number().default(60000),
    HONO_TRUSTED_ORIGINS: z
      .string()
      .transform((s) => s.split(",").map((v) => v.trim().replace(/\/$/, "")))
      .pipe(z.array(z.url())),
    RECORDER_ENABLED: z.stringbool().default(false),
  },
  runtimeEnv: {
    NODE_ENV: process.env.NODE_ENV,
    AGENT_SIGNIN_ENABLED: process.env.AGENT_SIGNIN_ENABLED,
    CLIPS_DIR: process.env.CLIPS_DIR,
    HONO_APP_URL: polyfillServer(process.env.HONO_APP_URL, "https://polyfill.url"),
    HONO_PORT: process.env.HONO_PORT,
    HONO_RATE_LIMIT: process.env.HONO_RATE_LIMIT,
    HONO_RATE_LIMIT_WINDOW_MS: process.env.HONO_RATE_LIMIT_WINDOW_MS,
    HONO_TRUSTED_ORIGINS: polyfillServer(process.env.HONO_TRUSTED_ORIGINS, "https://polyfill.url"),
    RECORDER_ENABLED: process.env.RECORDER_ENABLED,
  },
  emptyStringAsUndefined: true,
})
