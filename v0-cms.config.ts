import { z } from 'zod';
import { defaultSchema, defineCollection, defineConfig } from 'v0-cms/config';

export default defineConfig({
  collections: {
    academy: defineCollection({
      label: 'Academy lessons',
      schema: defaultSchema.extend({
        category: z.enum(['CRM basics', 'Lead management', 'Sales & property', 'Operations']),
        level: z.enum(['Beginner', 'Intermediate', 'Advanced']).default('Beginner'),
        durationMinutes: z.number().int().positive().default(5),
        featured: z.boolean().default(false),
        order: z.number().int().default(0),
      }),
    }),
  },
});
