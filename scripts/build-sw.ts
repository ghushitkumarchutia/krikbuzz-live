import { createHash } from "node:crypto";
import { readFile, writeFile, unlink } from "node:fs/promises";
import { transformWithOxc } from "vite";

const dir = "dist/web";
const manifest = dir + "/.vite/manifest.json";
const entries: Record<
  string,
  { file: string; css?: string[]; assets?: string[] }
> = JSON.parse(await readFile(manifest, "utf8"));
const paths = new Set([
  "/",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/crease.svg",
]);
for (const entry of Object.values(entries)) {
  for (const path of [
    entry.file,
    ...(entry.css ?? []),
    ...(entry.assets ?? []),
  ]) {
    if (!path.startsWith("assets/") || path.includes(".."))
      throw new Error("Unexpected asset path");
    paths.add("/" + path);
  }
}
if (![...paths].some((path) => path.endsWith(".css")))
  throw new Error("Missing Tailwind bundle");
const source = "web/src/pwa/sw.ts";
const { code } = await transformWithOxc(await readFile(source, "utf8"), source);
const hash = createHash("sha256").update(code);
for (const path of paths)
  hash
    .update(path)
    .update(await readFile(dir + (path === "/" ? "/index.html" : path)));
const build = { paths: [...paths], version: hash.digest("hex").slice(0, 20) };
await writeFile(
  dir + "/sw.js",
  "const build=" + JSON.stringify(build) + ";\n" + code,
);
await unlink(manifest);
