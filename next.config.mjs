/** @type {import("next").NextConfig} */
const nextConfig = {
  // Native modules stay outside the bundle and are loaded from node_modules at runtime.
  serverExternalPackages: ["better-sqlite3", "sharp", "fontkit"],
  poweredByHeader: false,
  devIndicators: false,
  allowedDevOrigins: ["127.0.0.1"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
