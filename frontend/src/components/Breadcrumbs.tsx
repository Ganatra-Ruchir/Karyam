"use client";

import Link from "next/link";
import { ChevronRight, Home } from "lucide-react";
import { usePathname } from "next/navigation";
import { useMemo } from "react";

const LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  teams: "Team Management",
  "hq-sentra": "HQ-Sentra",
  create: "New",
  edit: "Edit",
};

/** Ids are Mongo ObjectIds or other opaque tokens; route words are lowercase with dashes. */
const looksLikeId = (segment: string) => /^[a-f0-9]{24}$/i.test(segment) || /\d/.test(segment);

const labelFor = (segment: string) => {
  if (LABELS[segment]) return LABELS[segment];
  if (looksLikeId(segment)) return "Details";
  const words = segment.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export default function Breadcrumbs() {
  const pathname = usePathname() ?? "";

  const breadcrumbs = useMemo(() => {
    const paths = pathname.split("/").filter(Boolean);
    return paths
      .map((path, index) => ({
        name: labelFor(path),
        href: "/" + paths.slice(0, index + 1).join("/"),
        isLast: index === paths.length - 1,
      }))
      // The home icon already stands for /dashboard.
      .filter(crumb => crumb.href !== "/dashboard");
  }, [pathname]);

  if (breadcrumbs.length === 0) return null;

  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        <li>
          <Link href="/dashboard" className="hover:text-foreground transition-colors" aria-label="Dashboard">
            <Home className="h-4 w-4" aria-hidden="true" />
          </Link>
        </li>
        {breadcrumbs.map((crumb) => (
          <li key={crumb.href} className="flex items-center gap-1">
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
            {crumb.isLast ? (
              <span className="font-medium text-foreground" aria-current="page">{crumb.name}</span>
            ) : (
              <Link href={crumb.href} className="hover:text-foreground transition-colors">
                {crumb.name}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
