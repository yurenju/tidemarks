// The manifest as the build writes it, not as `vite.config.ts` spells it. `vite-plugin-pwa` lays
// the config over defaults of its own, so a member left out there can still ship — and no other
// suite sees this file: the browser one runs with the plugin off.

/// <reference types="node" />
import { fileURLToPath } from "node:url";
import type { VitePluginPWAAPI } from "vite-plugin-pwa";
import { resolveConfig } from "vite";
import { expect, test } from "vitest";

test("the built manifest names no theme colour, so Android's bars follow the system", async () => {
  const app = fileURLToPath(new URL("../..", import.meta.url));
  const config = await resolveConfig(
    { root: app, configFile: `${app}/vite.config.ts`, logLevel: "silent" },
    "build",
  );
  const pwa: VitePluginPWAAPI = config.plugins.find(({ name }) => name === "vite-plugin-pwa")?.api;
  const bundle: Parameters<VitePluginPWAAPI["generateBundle"]>[0] = {};
  pwa.generateBundle(bundle);

  const file = bundle?.["manifest.webmanifest"];
  const manifest = JSON.parse(file?.type === "asset" ? String(file.source) : "{}");
  expect(manifest).toMatchObject({ name: "Tidemarks" });
  expect(manifest).not.toHaveProperty("theme_color");
});
