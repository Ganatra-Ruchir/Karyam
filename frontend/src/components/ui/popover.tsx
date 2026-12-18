"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import { cn } from "@/lib/utils"

/**
 * Anchored popover.
 *
 * This is a hand-rolled primitive, not Radix. The content is portalled to
 * document.body so it escapes any `overflow: hidden` ancestor — but a portalled
 * element still sits in normal document flow unless it is positioned, which is
 * why this used to render at the very bottom of the page instead of beside its
 * trigger. Position is therefore computed here from the trigger's viewport rect.
 *
 * `position: fixed` rather than absolute, because getBoundingClientRect is
 * already viewport-relative; absolute would double-count the page scroll.
 */

interface PopoverContextType {
  open: boolean
  onOpenChange: (open: boolean) => void
  anchor: HTMLElement | null
  setAnchor: (node: HTMLElement | null) => void
}

const PopoverContext = React.createContext<PopoverContextType | null>(null)

const usePopover = () => {
  const context = React.useContext(PopoverContext)
  if (!context) {
    throw new Error("Popover components must be used within a Popover")
  }
  return context
}

interface PopoverProps {
  children: React.ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

const Popover = ({ children, open, onOpenChange }: PopoverProps) => {
  const [internalOpen, setInternalOpen] = React.useState(false)
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null)

  const isControlled = open !== undefined
  const isOpen = isControlled ? open : internalOpen

  const handleOpenChange = React.useCallback((newOpen: boolean) => {
    if (isControlled) {
      onOpenChange?.(newOpen)
    } else {
      setInternalOpen(newOpen)
    }
  }, [isControlled, onOpenChange])

  return (
    <PopoverContext.Provider
      value={{ open: isOpen, onOpenChange: handleOpenChange, anchor, setAnchor }}
    >
      {children}
    </PopoverContext.Provider>
  )
}

interface PopoverTriggerProps extends React.HTMLAttributes<HTMLElement> {
  asChild?: boolean
}

const PopoverTrigger = React.forwardRef<HTMLElement, PopoverTriggerProps>(
  ({ className, asChild = false, onClick, ...props }, ref) => {
    const { onOpenChange, open, setAnchor } = usePopover()

    const handleClick = (e: React.MouseEvent) => {
      onOpenChange(!open)
      onClick?.(e as any)
    }

    // Capture the trigger node for positioning, without dropping any ref the
    // caller already passed.
    const composeRef = React.useCallback(
      (node: HTMLElement | null) => {
        setAnchor(node)
        if (typeof ref === "function") ref(node)
        else if (ref) (ref as React.MutableRefObject<HTMLElement | null>).current = node
      },
      [ref, setAnchor]
    )

    if (asChild) {
      const child = React.Children.only(props.children as React.ReactElement)
      const childRef = (child as any).ref
      return React.cloneElement(child, {
        onClick: handleClick,
        ref: (node: HTMLElement | null) => {
          composeRef(node)
          if (typeof childRef === "function") childRef(node)
          else if (childRef) {
            ;(childRef as React.MutableRefObject<HTMLElement | null>).current = node
          }
        },
      } as any)
    }

    return (
      <button
        className={className}
        onClick={handleClick}
        ref={composeRef as React.Ref<HTMLButtonElement>}
        {...props}
      />
    )
  }
)
PopoverTrigger.displayName = "PopoverTrigger"

const PopoverAnchor = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={className} {...props} />
))
PopoverAnchor.displayName = "PopoverAnchor"

interface PopoverContentProps extends React.HTMLAttributes<HTMLDivElement> {
  align?: "start" | "center" | "end"
  side?: "top" | "bottom"
  sideOffset?: number
}

/** Keeps the panel off the very edge of the screen. */
const VIEWPORT_MARGIN = 8

const PopoverContent = React.forwardRef<HTMLDivElement, PopoverContentProps>(
  ({ className, align = "center", side = "bottom", sideOffset = 4, style, ...props }, ref) => {
    const { open, onOpenChange, anchor } = usePopover()
    const contentRef = React.useRef<HTMLDivElement | null>(null)
    const [coords, setCoords] = React.useState<{ top: number; left: number } | null>(null)

    const position = React.useCallback(() => {
      const content = contentRef.current
      if (!anchor || !content) return

      const t = anchor.getBoundingClientRect()
      const c = content.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight

      let top = side === "top" ? t.top - c.height - sideOffset : t.bottom + sideOffset

      // Flip to the opposite side when there is no room, instead of hanging off
      // the screen — a tall calendar opened near the bottom is the common case.
      if (
        side === "bottom" &&
        top + c.height > vh - VIEWPORT_MARGIN &&
        t.top - c.height - sideOffset > VIEWPORT_MARGIN
      ) {
        top = t.top - c.height - sideOffset
      } else if (
        side === "top" &&
        top < VIEWPORT_MARGIN &&
        t.bottom + c.height + sideOffset < vh - VIEWPORT_MARGIN
      ) {
        top = t.bottom + sideOffset
      }

      let left =
        align === "start"
          ? t.left
          : align === "end"
            ? t.right - c.width
            : t.left + t.width / 2 - c.width / 2

      // Clamp inside the viewport on both axes.
      left = Math.min(
        Math.max(VIEWPORT_MARGIN, left),
        Math.max(VIEWPORT_MARGIN, vw - c.width - VIEWPORT_MARGIN)
      )
      top = Math.min(
        Math.max(VIEWPORT_MARGIN, top),
        Math.max(VIEWPORT_MARGIN, vh - c.height - VIEWPORT_MARGIN)
      )

      setCoords({ top, left })
    }, [anchor, align, side, sideOffset])

    React.useLayoutEffect(() => {
      if (!open) {
        setCoords(null)
        return
      }
      position()

      // Capture phase: the trigger usually lives inside a scrolling container,
      // and scroll events do not bubble.
      window.addEventListener("scroll", position, true)
      window.addEventListener("resize", position)
      return () => {
        window.removeEventListener("scroll", position, true)
        window.removeEventListener("resize", position)
      }
    }, [open, position])

    React.useEffect(() => {
      const handleClickOutside = (event: MouseEvent) => {
        const target = event.target as Node
        // The trigger toggles on click. Treating it as "outside" here would
        // close the panel and let the click immediately reopen it.
        if (anchor?.contains(target)) return
        if (contentRef.current && !contentRef.current.contains(target)) {
          onOpenChange(false)
        }
      }

      const handleEscape = (event: KeyboardEvent) => {
        if (event.key === "Escape") onOpenChange(false)
      }

      if (open) {
        document.addEventListener("mousedown", handleClickOutside)
        document.addEventListener("keydown", handleEscape)
      }

      return () => {
        document.removeEventListener("mousedown", handleClickOutside)
        document.removeEventListener("keydown", handleEscape)
      }
    }, [open, onOpenChange, anchor])

    if (!open) return null

    return createPortal(
      <div
        ref={(node) => {
          contentRef.current = node
          if (typeof ref === "function") ref(node)
          else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = node
        }}
        style={{
          position: "fixed",
          top: coords?.top ?? 0,
          left: coords?.left ?? 0,
          // Hidden until measured, otherwise it flashes in the top-left corner
          // on the first paint.
          visibility: coords ? "visible" : "hidden",
          ...style,
        }}
        className={cn(
          "z-50 w-72 rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-none animate-fade-in",
          className
        )}
        {...props}
      />,
      document.body
    )
  }
)
PopoverContent.displayName = "PopoverContent"

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor }
