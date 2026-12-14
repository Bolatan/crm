import { z } from 'zod';
import { defaultSchema, defineCollection, defineConfig, fields } from 'v0-cms/config';

export default defineConfig({
  collections: {
    academy: defineCollection({
      label: 'OiK Academy',
      schema: defaultSchema.extend({
        category: z.enum(['Property', 'Finance', 'Operations', 'Sales']).default('Operations'),
        durationMinutes: z.number().int().min(1).max(600).default(5),
        featured: z.boolean().default(false),
        author: fields.textarea().optional(),
      }),
    }),
  },
});
