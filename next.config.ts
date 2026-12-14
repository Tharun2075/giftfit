import type { NextConfig } from "next";

// Fully dynamic app: every gift page reads live state, so Cache Components stay off.
const nextConfig: NextConfig = {
  turbopack: { root: __dirname },
  serverExternalPackages: ["sharp", "@libsql/client", "libsql"],
};

export default nextConfig;
