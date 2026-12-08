import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Embedded Postgres, its pgvector build and the PDF parser stay runtime dependencies.
  serverExternalPackages: ["@electric-sql/pglite", "@electric-sql/pglite-pgvector", "unpdf", "mammoth"],
  // Files read at runtime: migrations, the corpus (original files are served to readers) and stored vectors.
  outputFileTracingIncludes: {
    "/**": ["./migrations/**/*", "./corpus/files/**/*", "./corpus/*.json", "./corpus/updates/**/*", "./data/**/*"],
  },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
