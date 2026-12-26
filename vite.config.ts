import { defineConfig, type PluginOption } from "vite";
import react from "@vitejs/plugin-react-swc";
import { visualizer } from "rollup-plugin-visualizer";
import path from "path";

// https://vitejs.dev/config/
const analyze = process.env.ANALYZE === "true";
const plugins: PluginOption[] = [react()];
const vendorGroups = [
  // React core - rarely changes
  {
    name: "vendor-react",
    test: /node_modules\/(?:react|react-dom|react-router)\//,
  },
  // Split the editor shared by the two lazy query routes, not the app shell.
  {
    name: "vendor-monaco",
    // Group JavaScript only so the editor styles stay together.
    test: /node_modules\/(?:@monaco-editor|monaco-editor)\/.*\.js$/,
    // Rolldown measures source modules before minification.
    maxSize: 1_100_000,
  },
  // Radix UI components
  {
    name: "vendor-radix",
    test: /node_modules\/(?:@radix-ui\/react-alert-dialog|@radix-ui\/react-dialog|@radix-ui\/react-label|@radix-ui\/react-select|@radix-ui\/react-separator|@radix-ui\/react-slot|@radix-ui\/react-toast|@radix-ui\/react-tooltip)\//,
  },
  // Data/state management
  {
    name: "vendor-data",
    test: /node_modules\/(?:@supabase\/supabase-js|@tanstack\/react-query)\//,
  },
  // Utilities
  {
    name: "vendor-utils",
    test: /node_modules\/(?:date-fns|clsx|tailwind-merge|class-variance-authority)\//,
  },
];
if (analyze) {
  plugins.push(
    visualizer({
      filename: "dist/stats.html",
      gzipSize: true,
      brotliSize: true,
      open: false,
    }),
  );
}

export default defineConfig({
  server: {
    host: "::",
    port: 8080,
    proxy: {
      // Proxy API requests to backend - solves CSRF cross-origin issues
      // Note: Only proxy specific auth endpoints, not /auth itself (that's a React route)
      "/api": {
        target: process.env.VITE_API_BASE_URL || "http://localhost:8787",
        changeOrigin: true,
      },
      "/auth/me": {
        target: process.env.VITE_API_BASE_URL || "http://localhost:8787",
        changeOrigin: true,
      },
      "/auth/login": {
        target: process.env.VITE_API_BASE_URL || "http://localhost:8787",
        changeOrigin: true,
      },
      "/auth/logout": {
        target: process.env.VITE_API_BASE_URL || "http://localhost:8787",
        changeOrigin: true,
      },
      "/auth/register": {
        target: process.env.VITE_API_BASE_URL || "http://localhost:8787",
        changeOrigin: true,
      },
      "/health": {
        target: process.env.VITE_API_BASE_URL || "http://localhost:8787",
        changeOrigin: true,
      },
      "/teams": {
        target: process.env.VITE_API_BASE_URL || "http://localhost:8787",
        changeOrigin: true,
      },
      "/invites": {
        target: process.env.VITE_API_BASE_URL || "http://localhost:8787",
        changeOrigin: true,
      },
      "/folders": {
        target: process.env.VITE_API_BASE_URL || "http://localhost:8787",
        changeOrigin: true,
      },
      "/queries": {
        target: process.env.VITE_API_BASE_URL || "http://localhost:8787",
        changeOrigin: true,
      },
      "/approvals": {
        target: process.env.VITE_API_BASE_URL || "http://localhost:8787",
        changeOrigin: true,
      },
    },
  },
  plugins,
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        // Monaco registers editor features via side effects across chunks.
        strictExecutionOrder: true,
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: vendorGroups,
        },
      },
    },
  },
});
