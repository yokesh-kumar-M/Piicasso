// The build runs from the repository root because Studio imports ../sdk.
const backend = process.env.PIICASSO_RENDER_ORIGIN;
if (!/^https:\/\/[a-z0-9][a-z0-9-]*\.onrender\.com$/.test(backend || "")) {
  throw Error(
    "Set PIICASSO_RENDER_ORIGIN to the exact Render HTTPS origin without a trailing slash.",
  );
}
export const config = {
  framework: null,
  installCommand: "npm ci --prefix chameleon --no-audit --no-fund",
  buildCommand: "npm --prefix chameleon run build",
  outputDirectory: "chameleon/build",
  rewrites: [
    { source: "/login", destination: "/index.html" },
    { source: "/onboarding", destination: "/index.html" },
    ...["/v1/:path*", "/healthz", "/openapi.yaml"].map((source) => ({
      source,
      destination: backend + source,
    })),
  ],
  headers: [
    {
      source: "/(.*)",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        {
          key: "Permissions-Policy",
          value: "camera=(), microphone=(), geolocation=()",
        },
        {
          key: "Content-Security-Policy",
          value:
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
        },
      ],
    },
  ],
};
