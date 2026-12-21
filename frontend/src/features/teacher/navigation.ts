import {
  AudioLines,
  ClipboardCheck,
  FileText,
  LayoutDashboard,
  LibraryBig,
  type LucideIcon,
  ScanText,
  Settings,
  Sparkles,
  Users,
} from "lucide-react";

export type TeacherNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Match only the exact path (for the dashboard root). */
  exact?: boolean;
};

export const TEACHER_NAV: TeacherNavItem[] = [
  { href: "/teacher", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { href: "/teacher/recordings", label: "My Recordings", icon: AudioLines },
  { href: "/teacher/library", label: "Content Library", icon: LibraryBig },
  { href: "/teacher/analysis", label: "Lesson Analysis", icon: ScanText },
  { href: "/teacher/assistant", label: "Virtual TA", icon: Sparkles },
  { href: "/teacher/insights", label: "Student Insights", icon: Users },
  { href: "/teacher/assignments", label: "Revision Assignments", icon: ClipboardCheck },
  { href: "/teacher/papers", label: "Past-Paper Assignments", icon: FileText },
];

export const TEACHER_SETTINGS_NAV: TeacherNavItem = {
  href: "/teacher/settings",
  label: "Settings",
  icon: Settings,
};

export function isActive(item: TeacherNavItem, pathname: string): boolean {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export function currentSection(pathname: string): string {
  const all = [...TEACHER_NAV, TEACHER_SETTINGS_NAV];
  const match = [...all].reverse().find((item) => isActive(item, pathname));
  return match?.label ?? "Dashboard";
}
