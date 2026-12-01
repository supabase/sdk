// Serves site/ locally, the way GitHub Pages will: bun run preview-site
import { existsSync, statSync } from "node:fs";
import { dirname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const siteDir = resolve(dirname(fileURLToPath(import.meta.url)), "../site");
const port = Number(process.env.PORT ?? 4173);

Bun.serve({
  port,
  fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    const file = join(siteDir, normalize(path === "/" ? "/index.html" : path));
    if (
      !file.startsWith(siteDir) ||
      !existsSync(file) ||
      !statSync(file).isFile()
    ) {
      return new Response("Not found", { status: 404 });
    }
    return new Response(Bun.file(file));
  },
});
console.log(`Serving site/ at http://localhost:${port}/`);
