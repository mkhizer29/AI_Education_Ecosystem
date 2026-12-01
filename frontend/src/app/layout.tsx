import type { Metadata } from "next";
import { IBM_Plex_Sans, Patrick_Hand } from "next/font/google";

import "./globals.css";

// One sturdy, plain sans for everything: headings use heavier weights of the same family.
const plex = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-body",
  display: "swap",
});

// Handwriting, used only for what the tutor writes on the whiteboard.
const hand = Patrick_Hand({ subsets: ["latin"], weight: "400", variable: "--font-hand", display: "swap" });

export const metadata: Metadata = {
  title: "Classroom · AI Education Ecosystem",
  description:
    "A one-to-one maths tutor that teaches a step at a time, practice that checks your working, " +
    "and lesson insights for teachers.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${plex.variable} ${hand.variable} h-full antialiased`}>
      {/* Each area provides its own chrome: the home page, the student and the teacher workspaces. */}
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
