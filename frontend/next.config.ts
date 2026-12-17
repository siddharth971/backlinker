import type { NextConfig } from "next";

const internalApiUrl =
  process.env.INTERNAL_API_URL || "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  output: "standalone",
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${internalApiUrl}/api/v1/:path*`,
      },
      {
        source: "/health",
        destination: `${internalApiUrl}/health`,
      },
      {
        source: "/ready",
        destination: `${internalApiUrl}/ready`,
      },
    ];
  },
};

export default nextConfig;
