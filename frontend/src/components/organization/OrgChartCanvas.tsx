"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { AuthedAvatarImage } from "@/components/ui/authed-image";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { OrgChartNode } from "@/lib/api/orgAPI";

/** Hard ceiling on recursion depth so a pathological reporting chain cannot blow the render stack. */
const MAX_RENDER_DEPTH = 15;
/** Roots (depth 0) start expanded; anything deeper starts collapsed so a large tree stays usable. */
const DEFAULT_EXPANDED_DEPTH = 1;
/** Stable identity so root branches do not rebuild their ancestor set on every render. */
const NO_ANCESTORS: ReadonlySet<string> = new Set<string>();

export type OrgChartCanvasProps = {
  /** Every node that should be rendered. Nodes absent from this list are treated as if they do not exist. */
  nodes: OrgChartNode[];
  /** Ids of the nodes to render at the top level, in order. */
  roots: string[];
  /** Ids to visually emphasise; `null` means no search is active and nothing is muted. */
  highlightedIds: Set<string> | null;
  /** Optional collapse state override: `true` forces every branch open, `false` restores depth-based defaults. */
  expandAll?: boolean;
};

const fullNameOf = (node: OrgChartNode) => `${node.firstName} ${node.lastName}`.trim();

const initialsOf = (node: OrgChartNode) =>
  `${node.firstName.charAt(0)}${node.lastName.charAt(0)}`.toUpperCase() || "?";

type TreeNodeProps = {
  node: OrgChartNode;
  depth: number;
  ancestors: ReadonlySet<string>;
  childrenByParent: Map<string, OrgChartNode[]>;
  highlightedIds: Set<string> | null;
  isExpanded: (id: string, depth: number) => boolean;
  onToggle: (id: string, depth: number) => void;
};

function TreeNode({
  node,
  depth,
  ancestors,
  childrenByParent,
  highlightedIds,
  isExpanded,
  onToggle
}: TreeNodeProps) {
  // Cycle safety: a child that is already somewhere on this branch would recurse forever.
  const children = useMemo(
    () => (childrenByParent.get(node._id) ?? []).filter((child) => child._id !== node._id && !ancestors.has(child._id)),
    [childrenByParent, node._id, ancestors]
  );

  const nextAncestors = useMemo(() => {
    const next = new Set(ancestors);
    next.add(node._id);
    return next;
  }, [ancestors, node._id]);

  const hasChildren = children.length > 0;
  const canRecurse = depth + 1 < MAX_RENDER_DEPTH;
  const expanded = hasChildren && isExpanded(node._id, depth);
  const muted = highlightedIds !== null && !highlightedIds.has(node._id);
  const matched = highlightedIds !== null && highlightedIds.has(node._id);
  const name = fullNameOf(node);

  return (
    <div className="relative">
      <div
        className={cn(
          "flex w-72 shrink-0 items-start gap-3 rounded-xl border border-border bg-card p-3 shadow-sm transition-opacity",
          matched && "border-primary ring-2 ring-primary",
          muted && "opacity-50"
        )}
      >
        <Avatar size="sm">
          <AuthedAvatarImage src={node.avatarUrl} alt="" />
          <AvatarFallback>{initialsOf(node)}</AvatarFallback>
        </Avatar>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-baseline gap-2">
            <span className="truncate text-sm font-medium text-foreground">{name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{node.employeeId}</span>
          </div>
          {node.position ? <p className="truncate text-xs text-muted-foreground">{node.position}</p> : null}
          <div className="flex flex-wrap items-center gap-1.5">
            {node.department ? (
              <Badge variant="outline" size="sm">
                {node.department}
              </Badge>
            ) : null}
            {hasChildren ? (
              <Badge variant="secondary" size="sm">
                {children.length} direct {children.length === 1 ? "report" : "reports"}
              </Badge>
            ) : null}
            {/* This person has no manager recorded on them; the line above them
                is their team's manager. Marked so an inferred edge is never read
                as a stated one. */}
            {node.via === "team" ? (
              <Badge variant="outline" size="sm" title="Reporting line taken from this person's team, not recorded on their record">
                via team
              </Badge>
            ) : null}
          </div>
        </div>

        {hasChildren && canRecurse ? (
          <button
            type="button"
            onClick={() => onToggle(node._id, depth)}
            aria-expanded={expanded}
            aria-label={`${expanded ? "Collapse" : "Expand"} reports for ${name}`}
            className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {expanded ? (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        ) : null}
      </div>

      {hasChildren && !canRecurse ? (
        <p className="ml-6 mt-2 text-xs italic text-muted-foreground">
          Deeper levels hidden beyond {MAX_RENDER_DEPTH} levels.
        </p>
      ) : null}

      {expanded && canRecurse ? (
        <div className="relative ml-6 mt-3 space-y-3 border-l border-border pl-6">
          {children.map((child) => (
            <div key={child._id} className="relative">
              <span className="absolute -left-6 top-6 h-px w-6 bg-border" aria-hidden="true" />
              <TreeNode
                node={child}
                depth={depth + 1}
                ancestors={nextAncestors}
                childrenByParent={childrenByParent}
                highlightedIds={highlightedIds}
                isExpanded={isExpanded}
                onToggle={onToggle}
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function OrgChartCanvas({ nodes, roots, highlightedIds, expandAll = false }: OrgChartCanvasProps) {
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});

  // Switching in or out of "expand everything" discards manual toggles so the default is applied cleanly.
  useEffect(() => {
    setOverrides({});
  }, [expandAll]);

  const nodeById = useMemo(() => new Map(nodes.map((node) => [node._id, node])), [nodes]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string, OrgChartNode[]>();
    for (const node of nodes) {
      if (!node.managerId || !nodeById.has(node.managerId)) continue;
      const siblings = map.get(node.managerId);
      if (siblings) siblings.push(node);
      else map.set(node.managerId, [node]);
    }
    for (const siblings of map.values()) {
      siblings.sort((a, b) => fullNameOf(a).localeCompare(fullNameOf(b)));
    }
    return map;
  }, [nodes, nodeById]);

  const rootNodes = useMemo(
    () => roots.map((id) => nodeById.get(id)).filter((node): node is OrgChartNode => Boolean(node)),
    [roots, nodeById]
  );

  const isExpanded = useCallback(
    (id: string, depth: number) => {
      const override = overrides[id];
      if (typeof override === "boolean") return override;
      return expandAll || depth < DEFAULT_EXPANDED_DEPTH;
    },
    [overrides, expandAll]
  );

  const onToggle = useCallback(
    (id: string, depth: number) => {
      setOverrides((current) => {
        const currentlyExpanded =
          typeof current[id] === "boolean" ? current[id] : expandAll || depth < DEFAULT_EXPANDED_DEPTH;
        return { ...current, [id]: !currentlyExpanded };
      });
    },
    [expandAll]
  );

  if (rootNodes.length === 0) return null;

  return (
    <div className="overflow-x-auto pb-2">
      <div className="inline-block min-w-full space-y-4 p-1">
        {rootNodes.map((node) => (
          <TreeNode
            key={node._id}
            node={node}
            depth={0}
            ancestors={NO_ANCESTORS}
            childrenByParent={childrenByParent}
            highlightedIds={highlightedIds}
            isExpanded={isExpanded}
            onToggle={onToggle}
          />
        ))}
      </div>
    </div>
  );
}
