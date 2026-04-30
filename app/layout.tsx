import type { Metadata } from "next";
import { Nunito } from "next/font/google";
import Script from "next/script";
import PostHogProvider from "./components/PostHogProvider";
import "./globals.css";

const nunito = Nunito({
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Feed My Run",
  description: "Find food and drink stops along your running route",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`h-full ${nunito.className}`} suppressHydrationWarning>
      <body className="h-full" suppressHydrationWarning>
        <PostHogProvider>{children}</PostHogProvider>
        <Script
          src={`https://maps.googleapis.com/maps/api/js?key=${process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY}&loading=async&libraries=maps,places,geometry`}
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
