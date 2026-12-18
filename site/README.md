# Maestro documentation site

The documentation at https://maestro.maccredyreina.me is an
[Astro Starlight](https://starlight.astro.build) site. The pages are markdown
under `src/content/docs/`, and the sidebar in `astro.config.mjs` lists each
of them.

Build it with Bun:

```sh
bun install --frozen-lockfile
bun run build
```

The output is `dist/`; `bun run dev` serves the site while you edit. CI
builds the site on every push, and the Pages workflow copies
`scripts/install.sh` into `public/` before it builds and deploys.
