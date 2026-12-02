/// <reference types="vitest/config" />
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { assertProductionBuildEnv } from "./src/lib/viteProductionEnvGuard";

// SPDX-License-Identifier: AGPL-3.0-only

const OG = {
  title: "Yield Omega",
  description:
    "Onchain gamefi on MegaETH — Time Arena, DOUB prizes, and bright arcade-fantasy mascots.",
  siteName: "Yield Omega",
  locale: "en_US",
  imagePath: "/art/opengraph.jpg",
  /** Square JPEG (issue #57) — Twitter/X `summary` card while Open Graph keeps the wide hero. */
  twitterSquareImagePath: "/art/opengraph-square.jpg",
  imageAlt:
    "Yield Omega artwork: arena mascots, glossy hat-coins, rainbow, and voxel hills in arcade cartoon style",
  imageType: "image/jpeg",
} as const;

function escAttr(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function jpegDimensions(filePath: string): { width: number; height: number } | null {
  try {
    const buf = fs.readFileSync(filePath);
    if (buf.length < 10 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xc2) {
        const height = buf.readUInt16BE(i + 5);
        const width = buf.readUInt16BE(i + 7);
        return { width, height };
      }
      i += 2 + len;
    }
  } catch {
    /* missing or unreadable art at dev time */
  }
  return null;
}

function siteOriginFromEnv(mode: string): string {
  const raw = loadEnv(mode, process.cwd(), "VITE").VITE_SITE_URL?.trim() ?? "";
  return raw.replace(/\/$/, "");
}

function injectSocialMeta(mode: string) {
  const origin = siteOriginFromEnv(mode);
  const publicDir = fileURLToPath(new URL("./public", import.meta.url));
  const imageAbsPath = path.join(publicDir, "art", "opengraph.jpg");
  const twitterSquareAbsPath = path.join(publicDir, "art", "opengraph-square.jpg");
  const dims = jpegDimensions(imageAbsPath);
  const twitterDims = jpegDimensions(twitterSquareAbsPath);
  const imageUrl = origin ? `${origin}${OG.imagePath}` : OG.imagePath;
  const twitterImageUrl = origin ? `${origin}${OG.twitterSquareImagePath}` : OG.twitterSquareImagePath;
  const pageUrl = origin ? `${origin}/` : "/";
  const t = escAttr(OG.title);
  const d = escAttr(OG.description);
  const sn = escAttr(OG.siteName);
  const alt = escAttr(OG.imageAlt);
  const img = escAttr(imageUrl);
  const url = escAttr(pageUrl);
  const secureImageTag =
    origin.startsWith("https://") ?
      `\n    <meta property="og:image:secure_url" content="${img}" />`
    : "";

  const wh =
    dims ?
      `\n    <meta property="og:image:width" content="${String(dims.width)}" />\n    <meta property="og:image:height" content="${String(dims.height)}" />`
    : "";

  const twWh =
    twitterDims ?
      `\n    <meta name="twitter:image:width" content="${String(twitterDims.width)}" />\n    <meta name="twitter:image:height" content="${String(twitterDims.height)}" />`
    : "";

  const twitterImg = escAttr(twitterImageUrl);

  return {
    name: "yieldomega-social-meta",
    transformIndexHtml(html: string) {
      const block = `    <meta name="description" content="${d}" />
    <link rel="canonical" href="${url}" />
    <meta property="og:title" content="${t}" />
    <meta property="og:description" content="${d}" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${url}" />
    <meta property="og:site_name" content="${sn}" />
    <meta property="og:locale" content="${OG.locale}" />
    <meta property="og:image" content="${img}" />
    <meta property="og:image:url" content="${img}" />${secureImageTag}
    <meta property="og:image:type" content="${OG.imageType}" />${wh}
    <meta property="og:image:alt" content="${alt}" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${t}" />
    <meta name="twitter:description" content="${d}" />
    <meta name="twitter:image" content="${twitterImg}" />
    <meta name="twitter:image:alt" content="${alt}" />${twWh}`;

      return html.replace("<!-- %SOCIAL_META% -->", block);
    },
  };
}

function effectiveViteEnv(mode: string, key: string): string | undefined {
  if (process.env[key] !== undefined) {
    return process.env[key];
  }
  return loadEnv(mode, process.cwd(), "VITE")[key];
}

/** Dev-only: proxy `/indexer-proxy` → remote indexer (avoids production CORS on localhost). */
function indexerDevProxy(mode: string) {
  if (mode !== "development") {
    return undefined;
  }
  const target = loadEnv(mode, process.cwd(), "VITE").VITE_INDEXER_PROXY_TARGET?.trim();
  if (!target) {
    return undefined;
  }
  return {
    "/indexer-proxy": {
      target,
      changeOrigin: true,
      secure: true,
      rewrite: (path: string) => path.replace(/^\/indexer-proxy/, ""),
    },
  };
}

export default defineConfig(({ command, isPreview, mode }) => {
  assertProductionBuildEnv(
    { VITE_E2E_MOCK_WALLET: effectiveViteEnv(mode, "VITE_E2E_MOCK_WALLET") },
    {
      command,
      allowE2EMockWallet: process.env.ANVIL_E2E === "1",
    },
  );

  if (!isPreview && mode !== "test") {
    execFileSync("python3", [fileURLToPath(new URL("../scripts/sync-frontend-media.py", import.meta.url))], {
      stdio: "inherit",
      timeout: 120_000,
    });
  }

  return {
    plugins: [react(), injectSocialMeta(mode)],
    server: {
      proxy: indexerDevProxy(mode),
    },
    build: {
      // Rainbow/wagmi/WalletConnect pull large minified chunks; splitting further is a separate optimization.
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        onwarn(warning, defaultHandler) {
          // Upstream `ox` (via Coinbase, Reown, etc.) places `/*#__PURE__*/` where Rollup ignores it; behavior is safe.
          if (
            warning.code === "INVALID_ANNOTATION" &&
            typeof warning.id === "string" &&
            warning.id.includes("node_modules")
          ) {
            return;
          }
          defaultHandler(warning);
        },
      },
    },
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    test: {
      environment: "node",
      include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    },
  };
});
