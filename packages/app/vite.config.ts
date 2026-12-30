import { execFileSync } from "node:child_process";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { workerNavigationDenylist } from "./src/lib/worker-paths.ts";
import { linguiMacros } from "./lingui-babel.ts";

// The build stamp the app shows (`src/lib/version.ts`). Read here rather than at runtime
// because the service worker can be serving a bundle older than the one on the server, and
// only a value baked into that bundle describes the code actually running.
function git(...args: string[]): string {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    // Not a checkout — a tarball, or the test image, which copies sources without .git. The UI
    // says "dev build" rather than printing a hash that would be a guess.
    return "";
  }
}

const build = {
  commit: git("rev-parse", "--short", "HEAD"),
  dirty: git("status", "--porcelain") !== "",
  builtAt: new Date().toISOString(),
};

// Set by `playwright.config.ts` for the server the browser suite runs against, and by nothing
// else. Announced because the only way it reaches a build a person then keeps is by being left
// in a shell, and a Tidemarks with no service worker is not a failure anything else would report.
const noServiceWorker = process.env.TIDEMARKS_NO_SW === "1";
if (noServiceWorker) console.warn("TIDEMARKS_NO_SW=1 — building without the service worker");

// https://vite.dev/config/
export default defineConfig({
  define: {
    __BUILD__: JSON.stringify(build),
    // The public site this deployment belongs to, if any — see `src/lib/site.ts` for why the
    // official one is not written into the code. Empty unless CF_SITE_ORIGIN is set, which in
    // the official deployment happens in Workers Builds (docs/deployment.md).
    __SITE_ORIGIN__: JSON.stringify((process.env.CF_SITE_ORIGIN ?? "").trim().replace(/\/$/, "")),
  },
  plugins: [
    react(),
    // Lingui's macros, which are the whole point of writing `t` and `<Trans>` rather than
    // catalog lookups: they leave the English in the code where it is read and reviewed, and
    // turn it into a message id at build time. The preset filters itself down to files that
    // import a macro, so this is not a Babel pass over the whole tree.
    //
    // The Worker cannot have this — wrangler bundles it with esbuild and there is no Babel in
    // that path — so it names its messages explicitly instead (`worker/i18n.ts`).
    linguiMacros(),
    VitePWA({
      // **Off for the server the browser suite runs against** (`playwright.config.ts` sets
      // this), and for nothing else. That suite used to be pointed at the dev server, where a
      // service worker never registers at all; it is pointed at a real build now, where one
      // does — and a service worker answering the app shell from its cache is state carried
      // between specs, which is the shape flakiness takes when it has nothing to do with the
      // code. Every spec starts from an empty profile, so each would also pay for installing
      // one.
      //
      // The screen sweep is deliberately not given this: it still runs the dev server
      // (`playwright.sweep.config.ts`), which is what keeps `npm run dev` exercised in CI.
      disable: noServiceWorker,
      registerType: "autoUpdate",
      // app shell only: books and data live in Dexie, not the SW cache
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg}"],
        // The interface's own Latin face, and only it. `woff2` is not in the patterns above
        // because the CJK faces beside it are 58 MB and belong to IndexedDB instead
        // (`lib/web-font-store.ts`); these two are 90 KB and are the chrome, so an offline
        // open should draw in them rather than falling back to the platform's serif.
        runtimeCaching: [
          {
            urlPattern: /\/fonts\/source-serif-4-.*\.woff2$/,
            handler: "CacheFirst",
            options: { cacheName: "ui-font", expiration: { maxEntries: 4 } },
          },
        ],
        // Everything the Worker owns, or the service worker answers a navigation to it from
        // the cache with index.html and the request never reaches the network. That is not a
        // slow failure — the Worker is simply never asked (`lib/worker-paths.ts`).
        navigateFallbackDenylist: workerNavigationDenylist(),
      },
      manifest: {
        name: "Tidemarks",
        short_name: "Tidemarks",
        description: "epub reader with cross-device sync",
        display: "standalone",
        // The light theme's `--surface-page`, spelled out: a manifest is read before any CSS
        // is, so this is the one place a token has to be a literal. It is the light value and
        // not the dark one because both icons below are painted on that same paper — a splash
        // screen in night colours would frame them in a rectangle of the wrong century.
        background_color: "#f4eee2",
        // **The manifest deliberately has no `theme_color`**, and the absence is the feature.
        //
        // On Android an installed PWA paints the system status bar — the strip carrying the
        // clock and the battery — from this member, and from nothing else: the document's
        // `<meta name="theme-color">` cannot reach it. A manifest is one static file, so any
        // value here is one colour for both themes. Naming the light surface is what put a
        // paper bar over the dark theme, and naming the dark one would only move the same
        // fault onto the light theme. The manifest member that would have ended the choice
        // (`user_preferences.color_scheme_dark`) was reviewed in 2021 and never shipped.
        //
        // Having none hands the bar to the system's own light/dark setting instead, which
        // is what the reader's theme follows by default — so the bar sits a shade off the page
        // rather than opposite it. Measured on probes that gave the manifest, the tag, and a
        // runtime write three different colours.
        //
        // ⚠️ **The cost, and it is real.** Without this member the bar's fill comes from the
        // system while its icons come from the brightness of `<meta name="theme-color">`, which
        // tracks the reader's theme. A reader who picks the theme opposite their system gets
        // white icons on a white bar — no clock, no battery — until they change one of the two.
        // Accepted knowingly: the seam is what a reader sees constantly, and this is a state
        // they choose, can see, and can undo.
        //
        // **The bar at the bottom comes from here too**, in newer Chrome: it paints the system
        // navigation bar, the strip behind the gesture handle, from the same member, and with
        // none it takes the system's setting as well. Read from Chromium's source
        // (`WebappIntentDataProvider.getNavigationBarColor`), not measured on a device.
        //
        // ⚠️ **Android only.** Desktop Chromium's title bar and iOS's status bar both follow
        // the document, so they track the theme either way; nothing here reaches them.
        //
        // ⚠️ **It has to be spelled `undefined`, not merely left out.** The plugin lays this
        // object over defaults of its own, and its default is a green (`#42b883`) that then ships
        // in both themes. An explicit `undefined` wins over that and is dropped from the JSON;
        // `lib/web-manifest.test.ts` holds it there. The build warns that the app cannot be
        // installed without the member. It can.
        theme_color: undefined,
        icons: [
          { src: "favicon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          // Android crops a maskable icon to whatever shape the launcher uses, so this one is
          // a separate drawing: square, full-bleed, and with the mark inside the 80% safe
          // circle. Feeding it the SVG above would let a round mask cut the waves off.
          { src: "maskable-icon.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ],
  server: {
    port: process.env.PORT ? Number(process.env.PORT) : 5001,
    // Always strict, never Vite's "port taken, take the next one". The API sits on the very
    // next port, so drifting upward lands the app on top of it and the proxy below then talks
    // to itself. Refusing to start says which port is occupied; drifting says nothing until
    // every request to /api comes back as the React app.
    strictPort: true,
    // Every interface, not just loopback. Development often happens inside a container, and a
    // port forwarded into one arrives on the container's network interface — a server bound to
    // `localhost` there is unreachable from the browser on the host, with nothing in the log to
    // say why. What it costs: on a laptop the dev server is visible to the rest of the network.
    // Only this port needs it; the API below is reached through the proxy, from inside.
    host: true,
    // dev: API served by `wrangler dev` on 5002 (wrangler.jsonc sets that port)
    proxy: {
      "/api": "http://localhost:5002",
      "/auth": "http://localhost:5002",
      // The account pane calls /billing/checkout itself, so this has to be proxied like the two
      // above. /authorize and /mcp are not here because nothing in the app asks for them — they
      // are entered from outside.
      "/billing": "http://localhost:5002",
    },
  },
});
