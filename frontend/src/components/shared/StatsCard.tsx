"use client";

import React from "react";
import { LucideIcon, TrendingUp, TrendingDown } from "lucide-react";
import { cn } from "@/lib/utils";

interface StatsCardProps {
  title: string;
  value: string | number;
  icon: LucideIcon;
  trend?: {
    value: number;
    label?: string;
    isPositive?: boolean;
  };
  description?: string;
  iconColor?: string;
  iconBg?: string;
  className?: string;
  onClick?: () => void;
}

export function StatsCard({
  title,
  value,
  icon: Icon,
  trend,
  description,
  iconColor = "text-primary",
  iconBg = "bg-primary/10",
  className,
  onClick,
}: StatsCardProps) {
  const Wrapper = onClick ? 'button' : 'div';

  return (
    <Wrapper
      className={cn(
        "relative rounded-xl border border-border bg-card p-5",
        "transition-all duration-fast ease-out",
        "hover:shadow-md hover:-translate-y-0.5",
        onClick && "cursor-pointer active:scale-[0.99] text-left w-full",
        className
      )}
      onClick={onClick}
    >
      <div className="flex items-start justify-between">
        <div className="space-y-2">
          <p className="text-sm font-medium text-muted-foreground">{title}</p>
          <p className="text-2xl font-bold tracking-tight text-foreground">{value}</p>
          {trend && (
            <div className="flex items-center gap-1.5">
              {trend.isPositive !== undefined && (
                trend.isPositive ? (
                  <TrendingUp className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                ) : (
                  <TrendingDown className="h-3.5 w-3.5 text-error" aria-hidden="true" />
                )
              )}
              <span className={cn(
                "text-xs font-medium",
                trend.isPositive ? "text-success" : "text-error"
              )}>
                {trend.value > 0 ? '+' : ''}{trend.value}%
              </span>
              {trend.label && (
                <span className="text-xs text-muted-foreground">{trend.label}</span>
              )}
            </div>
          )}
          {description && (
            <p className="text-xs text-muted-foreground">{description}</p>
          )}
        </div>
        <div className={cn("flex h-10 w-10 items-center justify-center rounded-lg flex-shrink-0", iconBg)}>
          <Icon className={cn("h-5 w-5", iconColor)} aria-hidden="true" />
        </div>
      </div>
    </Wrapper>
  );
}
