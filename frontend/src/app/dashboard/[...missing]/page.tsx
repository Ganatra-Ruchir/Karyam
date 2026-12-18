import { notFound } from "next/navigation";

/**
 * Catches every /dashboard URL no page matches, so the dashboard's own
 * not-found screen renders inside the sidebar and navbar instead of the bare
 * root 404. Specific routes always win over a catch-all.
 */
export default function DashboardMissingPage() {
  notFound();
}
