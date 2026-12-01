import type { NextConfig } from "next";

/**
 * Content-Security-Policy: todo sale del mismo origen. Next.js inserta scripts y estilos inline, por eso
 * 'unsafe-inline'; igual impide cargar scripts de otros sitios o mandar datos afuera (connect-src). El QR de WhatsApp
 * es una imagen data:. `next dev` además necesita 'unsafe-eval' (React en desarrollo) y websockets para recargar.
 */
const isDev = process.env.NODE_ENV === "development";
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // Imagen de producción mínima (server.js + dependencias trazadas).
  output: "standalone",
  // Módulos nativos / solo servidor: no se empaquetan.
  serverExternalPackages: ["@node-rs/argon2", "pg", "ioredis"],
  poweredByHeader: false,
  // Solo afecta a `next dev`: permite abrir el panel también como http://127.0.0.1:<puerto>.
  allowedDevOrigins: ["localhost", "127.0.0.1"],
  experimental: {
    // Solo `next dev`: sin caché persistente en disco. Docker reutiliza el volumen de .next al recrear el contenedor y
    // una caché vieja dejaba las páginas recargándose en bucle ("HMR hash mismatch"). Primera carga algo más lenta.
    turbopackFileSystemCacheForDev: false,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
        ],
      },
    ];
  },
};

export default nextConfig;
