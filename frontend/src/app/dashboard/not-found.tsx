import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** Rendered inside the dashboard chrome for unknown /dashboard URLs and for `notFound()`. */
export default function DashboardNotFound() {
  return (
    <div className="flex justify-center p-4 sm:p-6">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileQuestion className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            Page not found
          </CardTitle>
          <CardDescription>
            There is nothing at this address. The link may be out of date, or the item may have been removed.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Button asChild>
            <Link href="/dashboard">Back to your dashboard</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard/my-activity">My Activity</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
