import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";

import "./globals.css";

// One typeface for the whole product: open, highly legible letterforms with a friendly, modern
// feel. Exposed as --font-jakarta.
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-jakarta", display: "swap" });

export const metadata: Metadata = {
  title: "AI Learn · AI Education Ecosystem",
  description:
    "AI Learn is an AI-powered space to learn, practise and teach: an AI tutor and exam practice for students, and lesson analysis with a virtual teaching assistant for teachers.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${jakarta.variable} h-full antialiased`}>
      {/* Each area provides its own chrome: the home page, the student and the teacher workspaces. */}
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
