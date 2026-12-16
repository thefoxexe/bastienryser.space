import type { NextConfig } from "next";

const securityHeaders = [
  // Le panel ne doit jamais apparaître dans un moteur de recherche.
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    // Logos envoyés via Server Action (les médias des posts passent par des URL signées).
    serverActions: { bodySizeLimit: "4mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Anciennes adresses des projets (appelés « chantiers » au début).
  async redirects() {
    return [
      { source: "/chantiers", destination: "/projets", permanent: true },
      { source: "/b/:slug/chantiers/:path*", destination: "/b/:slug/projets/:path*", permanent: true },
      // Le travail des agents a quitté les business pour Automatisations (liens des notifications, favoris).
      { source: "/b/:slug/prospection/a-appeler", destination: "/automatisations/:slug/prospection/suivi", permanent: false },
      { source: "/b/:slug/prospection", destination: "/automatisations/:slug/prospection", permanent: false },
      { source: "/b/:slug/prospection/:path*", destination: "/automatisations/:slug/prospection/:path*", permanent: false },
      { source: "/b/:slug/equipe", destination: "/automatisations/:slug/office", permanent: false },
      { source: "/b/:slug/bureau", destination: "/automatisations/:slug/office", permanent: false },
      { source: "/b/:slug/argent", destination: "/b/:slug", permanent: false },
    ];
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
