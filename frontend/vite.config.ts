import { defineConfig, type Plugin } from "vite"
import react from "@vitejs/plugin-react"
import path from "path"
import tailwindcss from "@tailwindcss/postcss"
import { siteHeaderModule } from "./src/ee/shell/header-module-plugin"
import { uiStringsManifest } from "./src/lib/i18n/ui-strings-manifest-plugin"
import { phoneLayoutPostcss } from "./src/lib/phone-layout"

/**
 * Injects `import React from 'react'` into react-filerobot-image-editor files
 * that use React.createElement without importing React (package bug — 6 files).
 */
function filerobotReactShim(): Plugin {
  return {
    name: "filerobot-react-shim",
    transform(code, id) {
      if (
        id.includes("react-filerobot-image-editor") &&
        code.includes("React.createElement") &&
        !code.includes("import React")
      ) {
        return { code: `import React from "react";\n${code}`, map: null }
      }
    },
  }
}

export default defineConfig({
  // `virtual:site-header`: the shared site header on a cloud build with
  // VITE_SHARED_HEADER on, a stub everywhere else. A build-config edge into
  // ee/, like the backend's route registration: the plugin itself is inert
  // unless the cloud image installed the header.
  plugins: [
    react(),
    filerobotReactShim(),
    siteHeaderModule({
      root: __dirname,
      stubPath: path.resolve(__dirname, "src/ee/shell/stub.tsx"),
      localeStubPath: path.resolve(__dirname, "src/lib/site-locale-stub.ts"),
      a11yStubPath: path.resolve(__dirname, "src/lib/site-a11y-stub.ts"),
      mediaEditorStubPath: path.resolve(__dirname, "src/ee/shell/media-editor-stub.ts"),
      hostedHeaderStubPath: path.resolve(__dirname, "src/ee/shell/hosted-header-stub.ts"),
    }),
    // The key list the server checks a deployment's `strings` overrides against.
    uiStringsManifest({ root: __dirname }),
  ],
  css: {
    // Tailwind, then the phone layout's one rule: every media query at the
    // app's width (`md:` / `max-md:`, globals.css's 768 px) becomes the rule,
    // in place (src/lib/phone-layout.ts). Replaces postcss.config.mjs.
    postcss: { plugins: [tailwindcss(), phoneLayoutPostcss(path.resolve(__dirname, "src"))] },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@remotion-pkg": path.resolve(__dirname, "../packages/remotion/src"),
    },
    dedupe: ["remotion", "react", "react-dom"],
  },
  server: {
    port: 3000,
    proxy: {
      "/v1": {
        target: process.env.VITE_API_URL || "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 3000,
    proxy: {
      "/v1": {
        target: process.env.VITE_API_URL || "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
  optimizeDeps: {
    include: [
      "react-filerobot-image-editor",
      "react-konva",
      "konva",
      "styled-components",
    ],
  },
  build: {
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules/")) return undefined;

          // Scoped packages
          if (id.includes("node_modules/@xyflow/")) return "xyflow";
          if (id.includes("node_modules/@radix-ui/")) return "radix-ui";
          if (id.includes("node_modules/@supabase/")) return "supabase";
          // @tanstack/* — react-query + react-virtual (list virtualization).
          // Grouped together so react-virtual rides the shared vendor chunk
          // instead of bloating the gallery/library route's initial chunk.
          if (id.includes("node_modules/@tanstack/")) return "query-vendor";
          if (id.includes("node_modules/@dnd-kit/")) return "dnd-kit";
          if (id.includes("node_modules/elkjs/")) return "elkjs";
          if (
            id.includes("node_modules/@tiptap/") ||
            id.includes("node_modules/prosemirror-")
          )
            return "tiptap";

          // Markdown + unified ecosystem
          if (
            id.includes("node_modules/react-markdown/") ||
            id.includes("node_modules/remark-") ||
            id.includes("node_modules/micromark") ||
            id.includes("node_modules/mdast-") ||
            id.includes("node_modules/unified/") ||
            id.includes("node_modules/unist-") ||
            id.includes("node_modules/devlop/")
          )
            return "markdown";

          // Remotion (lazy-loaded for Player preview)
          if (
            id.includes("node_modules/remotion/") ||
            id.includes("node_modules/@remotion/")
          )
            return "remotion";

          // Zod standalone
          if (id.includes("node_modules/zod/")) return "zod";

          // React core (after react-markdown etc.)
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/react-router-dom/") ||
            id.includes("node_modules/react-router/") ||
            id.includes("node_modules/scheduler/")
          )
            return "react-vendor";

          // UI utility libs grouped
          if (
            id.includes("node_modules/lucide-react/") ||
            id.includes("node_modules/sonner/") ||
            id.includes("node_modules/class-variance-authority/") ||
            id.includes("node_modules/clsx/") ||
            id.includes("node_modules/tailwind-merge/") ||
            id.includes("node_modules/next-themes/") ||
            id.includes("node_modules/zustand/")
          )
            return "ui-vendor";
        },
      },
    },
  },
})
