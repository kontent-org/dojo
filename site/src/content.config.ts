import { docsLoader } from "@astrojs/starlight/loaders";
import { docsSchema } from "@astrojs/starlight/schema";
import { defineCollection, z } from "astro:content";

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    // n: the page's place in the reading order; group: its sidebar group.
    schema: docsSchema({ extend: z.object({ n: z.number().default(0), group: z.string().default("") }) }),
  }),
};
