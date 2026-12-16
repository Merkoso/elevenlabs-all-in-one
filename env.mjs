import { createEnv } from '@t3-oss/env-nextjs';
import { z } from 'zod';

export const env = createEnv({
  server: {
    // Browsing an existing local workspace should also work without a configured proxy.
    IRON_SESSION_SECRET_KEY: z.string().optional(),
  },
  client: {},
  runtimeEnv: {
    IRON_SESSION_SECRET_KEY: process.env.IRON_SESSION_SECRET_KEY,
  },
});
