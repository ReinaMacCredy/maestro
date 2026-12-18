import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

import { uiSourceHash } from "./source-hash.ts"

const SLOT = '<script id="overview-data" type="application/json">null</script>'

// `vite dev` fills the data slot from the sample; the build leaves it for maestro to fill.
function sampleData(): Plugin {
  return {
    name: "maestro-sample-data",
    apply: "serve",
    transformIndexHtml: (html) =>
      html.replace(SLOT, () =>
        SLOT.replace("null", () =>
          JSON.stringify(JSON.parse(readFileSync(resolve(import.meta.dirname, "sample-data.json"), "utf8"))).replace(/</g, "\\u003c")
        )
      ),
  }
}

// Vite 8 inlines assets (assetsInlineLimit) and keeps one chunk (codeSplitting: false) but always links JS and CSS from the HTML; the page is opened from file://, so they go inline here.
function singleFile(): Plugin {
  let page = ""
  return {
    name: "maestro-single-file",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      const html = bundle["index.html"]
      if (!html || html.type !== "asset") throw new Error("no index.html in the bundle")
      const take = (name: string) => {
        const file = bundle[name]
        if (!file) throw new Error(`index.html links ${name}, which is not in the bundle`)
        delete bundle[name]
        return file.type === "chunk" ? file.code : String(file.source)
      }
      page = String(html.source)
        .replace(/<script type="module" crossorigin src="\.\/([^"]+)"><\/script>/g, (_, name: string) =>
          `<script type="module">${take(name).replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--")}</script>`
        )
        .replace(/<link rel="stylesheet" crossorigin href="\.\/([^"]+)">/g, (_, name: string) => `<style>${take(name)}</style>`)
        .replace('<meta charset="UTF-8" />', () => `<meta charset="UTF-8" />\n    <meta name="maestro-ui-source" content="${uiSourceHash(import.meta.dirname)}">`)
      const left = Object.keys(bundle).filter((name) => name !== "index.html")
      if (left.length) throw new Error(`not inlined: ${left.join(", ")}`)
      if (page.split(SLOT).length !== 2) throw new Error("the page must hold the data slot exactly once")
      html.source = page
    },
    writeBundle() {
      writeFileSync(resolve(import.meta.dirname, "../src/overview.html"), page)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), sampleData(), singleFile()],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    modulePreload: false,
    rolldownOptions: { output: { codeSplitting: false } },
  },
})
