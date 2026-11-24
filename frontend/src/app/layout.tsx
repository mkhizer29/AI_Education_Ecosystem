import type { Metadata } from "next";
import { Lexend } from "next/font/google";

import "./globals.css";

// One typeface for the whole product (designed for reading fluency). Exposed as --font-lexend.
const lexend = Lexend({ subsets: ["latin"], variable: "--font-lexend", display: "swap" });

export const metadata: Metadata = {
  title: "AI Learn · AI Education Ecosystem",
  description:
    "AI Learn is an AI-powered space to learn, practise and teach: an AI tutor and exam practice for students, and lesson analysis with a virtual teaching assistant for teachers.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${lexend.variable} h-full antialiased`}>
      {/* Each area provides its own chrome: the home page, the student and the teacher workspaces. */}
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
