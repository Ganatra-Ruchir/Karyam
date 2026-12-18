"use client";

import { useEffect, useMemo, useState } from "react";
import { Network, Search, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "@/components/ui/use-toast";
import { getErrorMessage } from "@/lib/errorHandler";
import { orgAPI, OrgChartNode } from "@/lib/api/orgAPI";
import OrgChartCanvas from "./OrgChartCanvas";

/** The chart endpoint may cap how many nodes it returns; the flag is advisory and not part of the base type. */
type OrgChartPayload = { nodes: OrgChartNode[]; roots: string[]; truncated?: boolean; hierarchyKnown?: boolean };

const matchesQuery = (node: OrgChartNode, query: string) => {
  const haystack = [
    `${node.firstName} ${node.lastName}`,
    node.employeeId,
    node.position ?? "",
    node.department ?? ""
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
};

/**
 * Top-level ids to render: the server's declared roots that actually exist, plus any node whose
 * manager is missing from the set (dangling ref, or an ancestor trimmed away by a search filter).
 */
const resolveRoots = (nodes: OrgChartNode[], declaredRoots: string[]) => {
  const present = new Set(nodes.map((node) => node._id));
  const claimed = new Set<string>();
  const resolved: string[] = [];

  for (const id of declaredRoots) {
    if (present.has(id) && !claimed.has(id)) {
      claimed.add(id);
      resolved.push(id);
    }
  }
  for (const node of nodes) {
    if (claimed.has(node._id)) continue;
    if (!node.managerId || !present.has(node.managerId)) {
      claimed.add(node._id);
      resolved.push(node._id);
    }
  }
  return resolved;
};

export default function OrgChart() {
  const [loading, setLoading] = useState(true);
  const [nodes, setNodes] = useState<OrgChartNode[]>([]);
  const [roots, setRoots] = useState<string[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [hierarchyKnown, setHierarchyKnown] = useState(true);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let active = true;

    const load = async () => {
      setLoading(true);
      try {
        const data = (await orgAPI.getChart()) as OrgChartPayload;
        if (!active) return;
        setNodes(Array.isArray(data?.nodes) ? data.nodes : []);
        setRoots(Array.isArray(data?.roots) ? data.roots : []);
        setTruncated(Boolean(data?.truncated));
        setHierarchyKnown(data?.hierarchyKnown !== false);
      } catch (e: unknown) {
        toast({
          title: "Failed to load chart",
          description: getErrorMessage(e, "Could not fetch the reporting structure"),
          variant: "destructive"
        });
      } finally {
        if (active) setLoading(false);
      }
    };

    load();
    return () => {
      active = false;
    };
  }, []);

  const view = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) {
      return {
        nodes,
        roots: resolveRoots(nodes, roots),
        highlightedIds: null as Set<string> | null,
        matchCount: 0
      };
    }

    const byId = new Map(nodes.map((node) => [node._id, node]));
    const matched = new Set<string>();
    const visible = new Set<string>();

    for (const node of nodes) {
      if (!matchesQuery(node, query)) continue;
      matched.add(node._id);

      // Walk up to the root so a match is never orphaned. The guard stops a corrupt manager cycle.
      const walked = new Set<string>();
      let current: OrgChartNode | undefined = node;
      while (current && !walked.has(current._id)) {
        walked.add(current._id);
        visible.add(current._id);
        current = current.managerId ? byId.get(current.managerId) : undefined;
      }
    }

    const visibleNodes = nodes.filter((node) => visible.has(node._id));
    return {
      nodes: visibleNodes,
      roots: resolveRoots(visibleNodes, roots),
      highlightedIds: matched,
      matchCount: matched.size
    };
  }, [nodes, roots, search]);

  const searching = search.trim().length > 0;

  return (
    <Card>
      <CardHeader className="gap-4">
        <div>
          <CardTitle>Reporting structure</CardTitle>
          <CardDescription>Who reports to whom across the organization.</CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, ID, position or department"
              aria-label="Search the reporting structure"
              className="pl-9"
            />
          </div>
          {searching ? (
            <>
              <span className="text-sm text-muted-foreground">
                {view.matchCount} {view.matchCount === 1 ? "match" : "matches"}
              </span>
              <Button variant="ghost" size="sm" onClick={() => setSearch("")}>
                <X className="h-4 w-4" aria-hidden="true" />
                Clear
              </Button>
            </>
          ) : (
            <span className="text-sm text-muted-foreground">
              {nodes.length} {nodes.length === 1 ? "team member" : "team members"}
            </span>
          )}
        </div>

        {truncated ? (
          <p className="rounded-lg border border-warning bg-warning-subtle px-3 py-2 text-sm text-warning">
            This chart was capped by the server, so some team members are not shown. Narrow the view with search.
          </p>
        ) : null}
      </CardHeader>

      <CardContent>
        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-20 w-72" />
            <Skeleton className="ml-6 h-20 w-72" />
            <Skeleton className="ml-6 h-20 w-72" />
          </div>
        ) : nodes.length === 0 ? (
          <EmptyState
            icon={Network}
            title="No reporting structure"
            description="Assign managers to team members and the reporting tree will appear here."
          />
        ) : !hierarchyKnown && !searching ? (
          <EmptyState
            icon={Network}
            title="No reporting structure recorded yet"
            description="Everyone here sits at the top level, so there is no hierarchy to draw. Give team members a manager, or put them in a team under one, and the chart will build itself from either."
          />
        ) : view.roots.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No matches"
            description="No team member matches that search. Try a different name, ID, position or department."
            action={{ label: "Clear search", onClick: () => setSearch("") }}
          />
        ) : (
          <OrgChartCanvas
            nodes={view.nodes}
            roots={view.roots}
            highlightedIds={view.highlightedIds}
            expandAll={searching}
          />
        )}
      </CardContent>
    </Card>
  );
}
