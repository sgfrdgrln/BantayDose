import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  async redirects() {
    return ["invite", "code", "token_hash"].map((key) => ({
      source: "/",
      destination: "/app",
      has: [{ type: "query" as const, key }],
      permanent: false,
    }));
  },
  outputFileTracingIncludes: {
    "/api/medications/lookup": ["./BantayDose_GAMOT_2026_Medication_Lookup.csv"],
  },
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
