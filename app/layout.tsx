import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { GoogleOAuthProvider } from "@react-oauth/google";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "Khel Association", template: "%s - Khel Association" },
  description: "Khel Association - manage tournaments, teams, players and matches",
  icons: { icon: "/Logo.png", apple: "/Logo.png" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col"><GoogleOAuthProvider
          clientId={
            process.env
              .NEXT_PUBLIC_GOOGLE_CLIENT_ID!
          }
        >

          {children}

        </GoogleOAuthProvider>
</body>
    </html>
  );
}
