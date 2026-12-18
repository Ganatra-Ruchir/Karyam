import { Spinner } from "@/components/ui/spinner";

/** Shown inside the dashboard chrome while a page's code loads. */
export default function DashboardLoading() {
  return <Spinner center size="lg" label="Loading page" className="min-h-[50vh]" />;
}
