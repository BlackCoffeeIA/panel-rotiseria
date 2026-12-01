import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";
import { cookies } from "next/headers";
import { getBrandingSafe } from "@/lib/branding";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import "./globals.css";

// Se descarga en el build y se sirve desde el propio panel (sin CDN externo en runtime).
const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-poppins",
  display: "swap",
});

/** Título y favicon con el nombre y el logo que cada negocio carga en Configuración. */
export async function generateMetadata(): Promise<Metadata> {
  const { name, logoUrl } = await getBrandingSafe();
  return {
    title: { default: `${name} — Panel`, template: `%s · ${name}` },
    description: `Gestión de pedidos, cocina y WhatsApp de ${name}.`,
    robots: { index: false, follow: false },
    icons: { icon: logoUrl },
  };
}

export const viewport: Viewport = {
  themeColor: "#0b0f17",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="es" className={poppins.variable} data-theme={theme}>
      <body className="min-h-dvh bg-bg text-fg">{children}</body>
    </html>
  );
}
