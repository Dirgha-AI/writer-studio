import 'dotenv/config';
import { serve } from '@hono/node-server';

import { createApp } from './app';

const app = createApp();

const port = parseInt(process.env.PORT || '3011', 10);
serve({ fetch: app.fetch, port }, () => {
  console.log(`Writer Studio API running on port ${port}`);
});
