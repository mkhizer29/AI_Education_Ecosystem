import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "AI Education Ecosystem",
  description: "AI instructor for students and virtual teaching assistant for teachers (FYP prototype).",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      {/* Each area provides its own chrome: SiteShell (home, student) or the teacher workspace. */}
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
