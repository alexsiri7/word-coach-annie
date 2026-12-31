import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import withPWA, { runtimeCaching } from "@ducanh2912/next-pwa";
import withBundleAnalyzer from "@next/bundle-analyzer";
import { execSync } from "child_process";
import { randomUUID } from "crypto";
import { writeFileSync } from "fs";
import { join } from "path";

function commitSha(): string {
  try {
    const envSha = process.env.COMMIT_SHA || process.env.RAILWAY_GIT_COMMIT_SHA;
    return envSha ? envSha.substring(0, 7) : execSync("git rev-parse --short HEAD", { encoding: "utf-8" }).trim();
  } catch {
    return "unknown";
  }
}

// version.json lets open tabs detect a new deploy. It carries a random per-build id rather
// than the commit SHA, so the deployed revision is not public (SEC-38).
writeFileSync(join(__dirname, "public", "version.json"), JSON.stringify({ version: randomUUID() }));

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // isomorphic-dompurify: externalized because its ESM/CJS hybrid does not bundle correctly
  // under webpack in Next.js 16 (peer issue with dompurify's jsdom path).
  // ioredis: uses node:diagnostics_channel (Node.js built-in) which webpack cannot bundle
  // @google/adk: dynamically requires optional peer deps (@mikro-orm/postgresql,
  // @mikro-orm/sqlite, GCS/OTel exporters) for session backends this app doesn't use.
  // Next.js's bundler tries to statically resolve those requires and fails the build.
  serverExternalPackages: ["@prisma/adapter-pg", "isomorphic-dompurify", "ioredis", "@google/adk"],
  // pdfkit (under @react-pdf/renderer since 4.9) loads its standard fonts lazily with
  // createRequire(import.meta.url)("#standard-fonts/Helvetica"). Under require, the package's
  // "imports" map resolves that to js/standard-fonts/*.cjs, but file tracing follows the
  // import condition and copies only the .mjs fonts into the standalone output, so PDF
  // export failed in production with "Cannot find module .../Helvetica.cjs" (#1842).
  // scripts/check-pdf-export.mjs renders a PDF from .next/standalone after every build.
  outputFileTracingIncludes: {
    "/api/**/*": ["./node_modules/pdfkit/js/standard-fonts/**/*.cjs"],
  },
  experimental: {
    // src/proxy.ts makes Next buffer request bodies, silently truncating them past this
    // limit (default 10 MB). Location image uploads allow 20 MB, which is ~26.7 MB as
    // base64 in an MCP add_location_image call.
    proxyClientMaxBodySize: "28mb",
    optimizePackageImports: [
      "lucide-react",
      "@radix-ui/react-accordion",
      "@radix-ui/react-alert-dialog",
      "@radix-ui/react-dialog",
      "@radix-ui/react-dropdown-menu",
      "@radix-ui/react-popover",
      "@radix-ui/react-select",
      "@radix-ui/react-tabs",
      "@radix-ui/react-tooltip",
      "@radix-ui/react-slot",
    ],
  },
  turbopack: {
    // Enable WASM support for harper.js: the binary.js entry point references
    // harper_wasm_bg.wasm via new URL("harper_wasm_bg.wasm", import.meta.url).
    // Turbopack ignores the webpack() asyncWebAssembly/layers experiments config,
    // so we configure native WASM resolution here.
    resolveAlias: {
      "harper_wasm_bg.wasm": "./node_modules/harper.js/dist/harper_wasm_bg.wasm",
    },
  },
  env: {
    NEXT_PUBLIC_BUILD_VERSION: commitSha(),
  },
  webpack(config: Record<string, unknown>, { isServer }: { isServer: boolean }) {
    if (!isServer) {
      config.experiments = { ...(config.experiments as Record<string, unknown>), asyncWebAssembly: true, layers: true };
    }
    return config;
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          // SEC-013: HSTS — 2-year max-age with includeSubDomains.
          // preload omitted intentionally: requires HSTS preload list submission
          // and is irreversible without a long lead time. Add preload once the
          // domain is confirmed stable.
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains",
          },
          // SEC-018: Permissions-Policy — disable browser APIs this app never uses.
          // Defense-in-depth: prevents XSS or third-party scripts from escalating
          // to sensitive device permission requests.
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
          },
          {
            key: "Cross-Origin-Opener-Policy",
            value: "same-origin",
          },
          {
            key: "Cross-Origin-Resource-Policy",
            value: "same-origin",
          },
        ],
      },
    ];
  },
};

const withAnalyzer = withBundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

const pwaConfig = withPWA({
  dest: "public",
  disable: process.env.NODE_ENV === "development",
  customWorkerSrc: "src/worker",
  // version.json is how open tabs notice a new deploy: a precached copy would be stale.
  // punland-prompt holds Pyodide (~16 MB), fetched only when an author opens the prompt preview.
  publicExcludes: ["!noprecache/**/*", "!version.json", "!punland-prompt/**/*"],
  cacheOnFrontEndNav: true,
  // The plugin defaults to reloading the page on every browser "online" event, which
  // would discard unsaved editor content when the connection flaps (WCA-037). Updates
  // are surfaced by the update banner instead, and reload only on its refresh action.
  reloadOnOnline: false,
  fallbacks: {
    document: "/offline",
  },
  workboxOptions: {
    skipWaiting: true,
    clientsClaim: true,
    runtimeCaching: [
      // Never cache OAuth or auth routes — the SW must not intercept redirects
      // in the OAuth flow or serve stale responses for login/consent pages.
      {
        urlPattern: ({ url }: { url: URL }) =>
          url.pathname.startsWith("/oauth/") || url.pathname.startsWith("/api/auth/"),
        handler: "NetworkOnly" as const,
      },
      // Navigation requests — NetworkFirst with 5s timeout so the SW serves
      // the cached shell when offline rather than waiting forever or falling
      // through to the browser's native error screen.
      // Covers all routes; the NetworkOnly OAuth rule above takes precedence
      // for /oauth/* and /api/auth/* because it is registered first.
      // NOTE: first-time visitors with no SW installed will still see the
      // browser error screen if offline — this is unavoidable until the SW
      // activates on a successful first load (skipWaiting + clientsClaim
      // handles all subsequent loads).
      {
        urlPattern: ({ request }: { request: Request }) =>
          request.mode === "navigate",
        handler: "NetworkFirst" as const,
        options: {
          cacheName: "app-shell",
          // 5s balances responsiveness (don't wait forever if offline) vs.
          // freshness (give the network a chance before serving cached shell).
          // On very slow connections this may serve stale content — adjust if
          // users on 2G/3G report unexpected offline-page appearances.
          networkTimeoutSeconds: 5,
          expiration: {
            maxEntries: 32,
            maxAgeSeconds: 24 * 60 * 60, // 24 hours
          },
          cacheableResponse: {
            statuses: [0, 200],
          },
        },
      },
      // Include the default caches (static assets, images, etc.)
      // Filter out the built-in `apis` entry — authenticated API responses
      // must not be cached on shared devices (MED-17).
      // NOTE: "apis" is the cacheName used by @ducanh2912/next-pwa ≥10.x.
      // Verify this string if upgrading the package.
      ...runtimeCaching.filter((entry) => entry.options?.cacheName !== "apis"),
    ],
  },
})(nextConfig);

export default withSentryConfig(withAnalyzer(pwaConfig), {
  // Suppresses source map upload logs during build
  silent: true,

  // Upload source maps only when SENTRY_AUTH_TOKEN is set
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,

  // Automatically tree-shake Sentry logger statements for smaller bundles
  // (v11 moved the top-level `disableLogger` here).
  webpack: {
    treeshake: {
      removeDebugLogging: true,
    },
  },

  // Keep source maps out of the deployed client bundles: delete them after
  // upload (`hideSourceMaps` no longer exists in the v11 build options).
  sourcemaps: {
    deleteSourcemapsAfterUpload: true,
  },
});
