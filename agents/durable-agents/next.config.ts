import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Database drivers and LangGraph's checkpointer run in Node; keep them out of the bundle.
  serverExternalPackages: ["pg", "@langchain/langgraph-checkpoint-postgres", "embedded-postgres"],
  // The "How it stays correct" page reads the recorded chaos run, the refund policy, and code snippets from lib/.
  outputFileTracingIncludes: { "/**": ["./results/*.json", "./config/*.json", "./lib/**/*.ts", "./lib/db/migrations/*.sql"] },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
