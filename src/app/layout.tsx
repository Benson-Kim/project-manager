import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Newsreader, Plus_Jakarta_Sans, Poppins } from "next/font/google";
import { headers } from "next/headers";
import { LiveAnnouncer } from "@/components/ui/announcer";
import { Toaster } from "@/components/ui/toast";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { ThemeScript } from "@/components/theme/theme-script";
import { messages } from "@/lib/messages";
import { ServiceWorkerRegistration } from "./sw-register";
import "./globals.css";

const poppins = Poppins({
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-poppins",
});

// The notes page sheet offers four typefaces (ADR-0084); nothing else uses them.
const newsreader = Newsreader({
  weight: ["400", "600", "700"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-newsreader",
});

const jetbrainsMono = JetBrains_Mono({
  weight: ["400", "500"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-jetbrains-mono",
});

const plusJakarta = Plus_Jakarta_Sans({
  weight: ["500", "600", "700"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-plus-jakarta",
});

export const metadata: Metadata = {
  title: {
    default: messages.app.name,
    template: `%s · ${messages.app.name}`,
  },
  description:
    "Mobile-first project management: charter, stakeholders, meetings, financials, risks, to-dos and reports.",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1220" },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // The per-request CSP nonce (src/proxy.ts) also nonces the pre-paint theme
  // script; reading headers() keeps every page dynamic so the nonce applies.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <ThemeScript nonce={nonce} />
      </head>
      <body
        className={`${poppins.variable} ${newsreader.variable} ${jetbrainsMono.variable} ${plusJakarta.variable} min-h-dvh font-sans antialiased`}
      >
        <ThemeProvider>
          <LiveAnnouncer>
            <Toaster>{children}</Toaster>
          </LiveAnnouncer>
        </ThemeProvider>
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}
