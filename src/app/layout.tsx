import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ShifaCare Family Clinic — Booking Assistant",
  description:
    "AI-assisted patient appointment booking, rescheduling, and cancellation for ShifaCare Family Clinic.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Lato:wght@400;700&family=Newsreader:opsz,wght@6..72,500;6..72,600&family=Red+Hat+Mono:wght@500&display=swap"
        />
      </head>
      <body className="min-h-screen bg-light-surface text-light-on-surface antialiased">
        {children}
      </body>
    </html>
  );
}
