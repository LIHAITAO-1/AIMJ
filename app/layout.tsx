import type { Metadata } from "next";
import "./globals.css";
import SeedDefaults from "@/components/SeedDefaults";
import CreativeSyncBootstrap from "@/components/CreativeSyncBootstrap";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";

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
        {children}
      </body>
    </html>
  );
}
