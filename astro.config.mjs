import { rename } from "node:fs/promises";
import { defineConfig } from "astro/config";

export default defineConfig({
  output: "static",
  compressHTML: true,
  site: process.env.PUBLIC_SITE_URL || "https://polarbirdastrology.com",
  trailingSlash: "never",
  integrations: [
    {
      name: "localized-not-found-pages",
      hooks: {
        "astro:build:done": async ({ dir }) => {
          // Cloudflare Pages looks for a 404.html file in each parent directory.
          await Promise.all(
            ["ja", "de"].map((lang) =>
              rename(new URL(`${lang}/404/index.html`, dir), new URL(`${lang}/404.html`, dir))
            )
          );
        }
      }
    }
  ]
});
