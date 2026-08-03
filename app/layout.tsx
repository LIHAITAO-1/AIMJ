import type { Metadata } from "next";
import "./globals.css";
import SeedDefaults from "@/components/SeedDefaults";
import CreativeSyncBootstrap from "@/components/CreativeSyncBootstrap";
import { APP_NAME, APP_TAGLINE, ICP_RECORD_NUMBER, ICP_RECORD_URL } from "@/lib/brand";

export const metadata: Metadata = {
  title: APP_NAME,
  description: APP_TAGLINE,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen antialiased">
        <SeedDefaults />
        <CreativeSyncBootstrap />
        <div className="flex min-h-screen flex-col">
          <main className="flex-1">{children}</main>
          <footer className="border-t border-white/8 bg-[#040816]/80 px-6 py-4 backdrop-blur-xl">
            <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 text-center text-xs text-stage-soft sm:flex-row sm:text-left">
              <span>{APP_NAME}</span>
              <a
                href={ICP_RECORD_URL}
                target="_blank"
                rel="noreferrer"
                className="transition hover:text-white"
              >
                {ICP_RECORD_NUMBER}
              </a>
            </div>
          </footer>
        </div>
      </body>
    </html>
  );
}
