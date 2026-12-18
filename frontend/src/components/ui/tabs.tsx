"use client"

import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/* ─── Tabs Root ─────────────────────────────────────────────────────── */

const Tabs = TabsPrimitive.Root

/* ─── TabsList ──────────────────────────────────────────────────────── */

const tabsListVariants = cva(
  "inline-flex items-center justify-center rounded-xl bg-muted p-1 text-muted-foreground dark:bg-[rgba(255,255,255,0.04)]"
)

const TabsList = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List> &
    VariantProps<typeof tabsListVariants>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    className={cn(tabsListVariants(), className)}
    {...props}
  />
))
TabsList.displayName = TabsPrimitive.List.displayName

/* ─── TabsTrigger ───────────────────────────────────────────────────── */

const tabsTriggerVariants = cva(
  [
    "inline-flex items-center justify-center whitespace-nowrap rounded-lg px-3 py-1.5",
    "text-sm font-medium transition-all duration-200 ease-out",
    "ring-offset-background",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2",
    "disabled:pointer-events-none disabled:opacity-disabled",
    "data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm",
    "dark:data-[state=active]:bg-[rgba(255,255,255,0.08)] dark:data-[state=active]:shadow-[0_0_8px_rgba(59,130,246,0.1)]",
    "data-[state=inactive]:text-muted-foreground data-[state=inactive]:hover:bg-background/50 data-[state=inactive]:hover:text-foreground",
    "dark:data-[state=inactive]:hover:bg-[rgba(255,255,255,0.04)]",
  ].join(" ")
)

const TabsTrigger = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger> &
    VariantProps<typeof tabsTriggerVariants>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(tabsTriggerVariants(), className)}
    {...props}
  />
))
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName

/* ─── TabsContent ───────────────────────────────────────────────────── */

const tabsContentVariants = cva(
  [
    "mt-3 animate-fade-in",
    "ring-offset-background",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2",
  ].join(" ")
)

const TabsContent = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content> &
    VariantProps<typeof tabsContentVariants>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn(tabsContentVariants(), className)}
    {...props}
  />
))
TabsContent.displayName = TabsPrimitive.Content.displayName

export { Tabs, TabsList, TabsTrigger, TabsContent }
