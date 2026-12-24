import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite ships WASM + data files that must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  // forbidden(): show "finish account setup" or "access denied" in place, without redirect chains.
  // Attached files are uploaded through a server action: 5 MB plus the form around it.
  experimental: { authInterrupts: true, serverActions: { bodySizeLimit: "6mb" } },
  // Development logs would otherwise print server-action arguments, which include passwords and 2FA codes.
  logging: { serverFunctions: false },
  // The development badge covered buttons, on phones above all. Errors still show without it.
  devIndicators: false,
};

export default nextConfig;
