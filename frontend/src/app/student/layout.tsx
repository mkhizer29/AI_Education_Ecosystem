import { SiteShell } from "@/components/site-shell";

// Keeps the student area's existing header/footer chrome after the root layout was slimmed down
// (the teacher workspace uses its own full-height shell). Owner of the student UI may replace this.
export default function StudentLayout({ children }: LayoutProps<"/student">) {
  return <SiteShell>{children}</SiteShell>;
}
