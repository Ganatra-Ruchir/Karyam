"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import { Check, ChevronRight, Circle } from "lucide-react"

const cn = (...classes: (string | boolean | undefined)[]) => classes.filter(Boolean).join(" ")

interface DropdownMenuContextType {
  open: boolean
  onOpenChange: (open: boolean) => void
  triggerRef: HTMLElement | null
  setTriggerRef: (ref: HTMLElement | null) => void
}

const DropdownMenuContext = React.createContext<DropdownMenuContextType | null>(null)

const useDropdownMenu = () => {
  const context = React.useContext(DropdownMenuContext)
  if (!context) {
    throw new Error("DropdownMenu components must be used within a DropdownMenu")
  }
  return context
}

interface DropdownMenuProps {
  children: React.ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
  modal?: boolean
}

const DropdownMenu = ({ children, open, onOpenChange, modal = true }: DropdownMenuProps) => {
  const [internalOpen, setInternalOpen] = React.useState(false)
  const [triggerRef, setTriggerRef] = React.useState<HTMLElement | null>(null)
  
  const isControlled = open !== undefined
  const currentOpen = isControlled ? open : internalOpen
  const handleOpenChange = React.useCallback((newOpen: boolean) => {
    if (isControlled) {
      onOpenChange?.(newOpen)
    } else {
      setInternalOpen(newOpen)
    }
  }, [isControlled, onOpenChange])

  return (
    <DropdownMenuContext.Provider value={{ 
      open: currentOpen, 
      onOpenChange: handleOpenChange, 
      triggerRef, 
      setTriggerRef 
    }}>
      <div className="relative">{children}</div>
    </DropdownMenuContext.Provider>
  )
}

interface DropdownMenuTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean
}

const DropdownMenuTrigger = React.forwardRef<HTMLButtonElement, DropdownMenuTriggerProps>(
  ({ className, asChild = false, onClick, children, disabled, ...props }, ref) => {
    const { open, onOpenChange, setTriggerRef } = useDropdownMenu()
    const internalRef = React.useRef<HTMLButtonElement>(null)
    
    React.useImperativeHandle(ref, () => internalRef.current!)
    
    const handleClick = React.useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
      if (disabled) return
      setTriggerRef(internalRef.current)
      onOpenChange(!open)
      onClick?.(e)
    }, [disabled, open, onOpenChange, onClick, setTriggerRef])

    const handleKeyDown = React.useCallback((e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (disabled) return
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
        e.preventDefault()
        setTriggerRef(internalRef.current)
        onOpenChange(true)
      }
    }, [disabled, onOpenChange, setTriggerRef])

    if (asChild) {
      const child = React.Children.only(children) as React.ReactElement
      return React.cloneElement(child, {
        ref: internalRef,
        onClick: handleClick,
        onKeyDown: handleKeyDown,
        "aria-expanded": open,
        "aria-haspopup": "true",
      } as any)
    }

    return (
      <button
        ref={internalRef}
        type="button"
        className={className}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="true"
        {...props}
      >
        {children}
      </button>
    )
  }
)
DropdownMenuTrigger.displayName = "DropdownMenuTrigger"

const DropdownMenuGroup = ({ children }: { children: React.ReactNode }) => (
  <div role="group">{children}</div>
)

const DropdownMenuPortal = ({ children }: { children: React.ReactNode }) => {
  return <>{children}</>
}

interface DropdownMenuContentProps extends React.HTMLAttributes<HTMLDivElement> {
  sideOffset?: number
  align?: "start" | "center" | "end"
  alignOffset?: number
  collisionPadding?: number
}

const DropdownMenuContent = React.forwardRef<HTMLDivElement, DropdownMenuContentProps>(
  ({ 
    className, 
    sideOffset = 4, 
    align = "start",
    alignOffset = 0,
    collisionPadding = 8,
    onKeyDown,
    ...props 
  }, ref) => {
    const { open, onOpenChange, triggerRef } = useDropdownMenu()
    const contentRef = React.useRef<HTMLDivElement>(null)
    
    React.useImperativeHandle(ref, () => contentRef.current!)
    
    React.useEffect(() => {
      const handleClickOutside = (event: MouseEvent) => {
        if (
          contentRef.current && 
          !contentRef.current.contains(event.target as Node) &&
          triggerRef &&
          !triggerRef.contains(event.target as Node)
        ) {
          onOpenChange(false)
        }
      }
      
      if (open) {
        setTimeout(() => {
          document.addEventListener("mousedown", handleClickOutside)
        }, 0)
      }
      
      return () => {
        document.removeEventListener("mousedown", handleClickOutside)
      }
    }, [open, onOpenChange, triggerRef])
    
    const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Escape") {
        event.preventDefault()
        onOpenChange(false)
        triggerRef?.focus()
      }
      onKeyDown?.(event)
    }, [onOpenChange, onKeyDown, triggerRef])
    
    React.useEffect(() => {
      if (open && contentRef.current) {
        const focusable = contentRef.current.querySelector<HTMLElement>(
          '[role="menuitem"]:not([data-disabled="true"])'
        )
        focusable?.focus()
      }
    }, [open])

    if (!open) return null

    return (
      <DropdownMenuPortal>
        <div
          ref={contentRef}
          role="menu"
          aria-orientation="vertical"
          tabIndex={-1}
          className={cn(
            "absolute z-50 min-w-[8rem] overflow-hidden rounded-xl border bg-popover text-popover-foreground p-1 shadow-lg",
            "animate-in fade-in-0 zoom-in-95",
            "dark:border-[rgba(255,255,255,0.08)] dark:bg-[#0a0a0a] dark:shadow-[0_8px_30px_rgba(0,0,0,0.5),0_0_1px_rgba(255,255,255,0.05)]",
            "backdrop-blur-xl",
            align === "end" && "right-0",
            align === "center" && "left-1/2 -translate-x-1/2",
            align === "start" && "left-0",
            className
          )}
          style={{ top: `calc(100% + ${sideOffset}px)` }}
          onKeyDown={handleKeyDown}
          {...props}
        />
      </DropdownMenuPortal>
    )
  }
)
DropdownMenuContent.displayName = "DropdownMenuContent"

interface DropdownMenuItemProps extends React.HTMLAttributes<HTMLDivElement> {
  inset?: boolean
  disabled?: boolean
}

const DropdownMenuItem = React.forwardRef<HTMLDivElement, DropdownMenuItemProps>(
  ({ className, inset, disabled, onClick, onKeyDown, ...props }, ref) => {
    const { onOpenChange } = useDropdownMenu()
    
    const handleClick = React.useCallback((e: React.MouseEvent<HTMLDivElement>) => {
      if (disabled) return
      onClick?.(e)
      onOpenChange(false)
    }, [disabled, onClick, onOpenChange])
    
    const handleKeyDown = React.useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
      if (disabled) return
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault()
        handleClick(e as any)
      }
      onKeyDown?.(e)
    }, [disabled, handleClick, onKeyDown])
    
    return (
      <div
        ref={ref}
        role="menuitem"
        tabIndex={disabled ? -1 : 0}
        data-disabled={disabled}
        aria-disabled={disabled}
        className={cn(
          "relative flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none",
          "transition-all duration-150 ease-out",
          "hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground",
          "dark:hover:bg-[rgba(255,255,255,0.06)] dark:focus:bg-[rgba(255,255,255,0.06)]",
          disabled && "pointer-events-none opacity-50",
          inset && "pl-8",
          className
        )}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        {...props}
      />
    )
  }
)
DropdownMenuItem.displayName = "DropdownMenuItem"

interface DropdownMenuCheckboxItemProps extends React.HTMLAttributes<HTMLDivElement> {
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
  disabled?: boolean
}

const DropdownMenuCheckboxItem = React.forwardRef<HTMLDivElement, DropdownMenuCheckboxItemProps>(
  ({ className, children, checked, onCheckedChange, disabled, onClick, ...props }, ref) => {
    const handleClick = React.useCallback((e: React.MouseEvent<HTMLDivElement>) => {
      if (disabled) return
      onCheckedChange?.(!checked)
      onClick?.(e)
    }, [checked, disabled, onCheckedChange, onClick])

    return (
      <div
        ref={ref}
        role="menuitemcheckbox"
        aria-checked={checked}
        data-disabled={disabled}
        tabIndex={disabled ? -1 : 0}
        className={cn(
          "relative flex cursor-pointer select-none items-center rounded-lg py-2 pl-8 pr-2.5 text-sm outline-none",
          "transition-all duration-150 ease-out",
          "hover:bg-accent focus:bg-accent",
          "dark:hover:bg-[rgba(255,255,255,0.06)] dark:focus:bg-[rgba(255,255,255,0.06)]",
          disabled && "pointer-events-none opacity-50",
          className
        )}
        onClick={handleClick}
        {...props}
      >
        <span className="absolute left-2.5 flex h-3.5 w-3.5 items-center justify-center">
          {checked && <Check className="h-4 w-4 text-primary" />}
        </span>
        {children}
      </div>
    )
  }
)
DropdownMenuCheckboxItem.displayName = "DropdownMenuCheckboxItem"

interface DropdownMenuRadioGroupProps {
  value?: string
  onValueChange?: (value: string) => void
  children: React.ReactNode
}

const DropdownMenuRadioGroup = ({ value, onValueChange, children }: DropdownMenuRadioGroupProps) => {
  return (
    <div role="radiogroup">
      {React.Children.map(children, child => {
        if (React.isValidElement(child)) {
          return React.cloneElement(child, {
            checked: (child.props as any).value === value,
            onCheckedChange: () => onValueChange?.((child.props as any).value)
          } as any)
        }
        return child
      })}
    </div>
  )
}

interface DropdownMenuRadioItemProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string
  checked?: boolean
  onCheckedChange?: () => void
  disabled?: boolean
}

const DropdownMenuRadioItem = React.forwardRef<HTMLDivElement, DropdownMenuRadioItemProps>(
  ({ className, children, checked, onCheckedChange, disabled, onClick, ...props }, ref) => {
    const handleClick = React.useCallback((e: React.MouseEvent<HTMLDivElement>) => {
      if (disabled) return
      onCheckedChange?.()
      onClick?.(e)
    }, [disabled, onCheckedChange, onClick])
    
    return (
      <div
        ref={ref}
        role="menuitemradio"
        aria-checked={checked}
        data-disabled={disabled}
        tabIndex={disabled ? -1 : 0}
        className={cn(
          "relative flex cursor-pointer select-none items-center rounded-lg py-2 pl-8 pr-2.5 text-sm outline-none",
          "transition-all duration-150 ease-out",
          "hover:bg-accent focus:bg-accent",
          "dark:hover:bg-[rgba(255,255,255,0.06)] dark:focus:bg-[rgba(255,255,255,0.06)]",
          disabled && "pointer-events-none opacity-50",
          className
        )}
        onClick={handleClick}
        {...props}
      >
        <span className="absolute left-2.5 flex h-3.5 w-3.5 items-center justify-center">
          {checked && <Circle className="h-2 w-2 fill-primary text-primary" />}
        </span>
        {children}
      </div>
    )
  }
)
DropdownMenuRadioItem.displayName = "DropdownMenuRadioItem"

interface DropdownMenuLabelProps extends React.HTMLAttributes<HTMLDivElement> {
  inset?: boolean
}

const DropdownMenuLabel = React.forwardRef<HTMLDivElement, DropdownMenuLabelProps>(
  ({ className, inset, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "px-2.5 py-1.5 text-xs font-semibold text-foreground/70 uppercase tracking-wider",
        inset && "pl-8",
        className
      )}
      {...props}
    />
  )
)
DropdownMenuLabel.displayName = "DropdownMenuLabel"

const DropdownMenuSeparator = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      role="separator"
      aria-orientation="horizontal"
      className={cn("-mx-1 my-1 h-px bg-border dark:bg-[rgba(255,255,255,0.06)]", className)}
      {...props}
    />
  )
)
DropdownMenuSeparator.displayName = "DropdownMenuSeparator"

const DropdownMenuShortcut = ({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) => {
  return (
    <span
      className={cn("ml-auto text-xs tracking-widest text-muted-foreground/60", className)}
      {...props}
    />
  )
}
DropdownMenuShortcut.displayName = "DropdownMenuShortcut"

interface DropdownMenuSubProps {
  children: React.ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

const DropdownMenuSub = ({ children }: DropdownMenuSubProps) => <>{children}</>

const DropdownMenuSubContent = DropdownMenuContent

interface DropdownMenuSubTriggerProps extends React.HTMLAttributes<HTMLDivElement> {
  inset?: boolean
  disabled?: boolean
}

const DropdownMenuSubTrigger = React.forwardRef<HTMLDivElement, DropdownMenuSubTriggerProps>(
  ({ className, inset, children, ...props }, ref) => (
    <div
      ref={ref}
      role="menuitem"
      aria-haspopup="true"
      className={cn(
        "flex cursor-pointer select-none items-center rounded-lg px-2.5 py-2 text-sm outline-none",
        "transition-all duration-150 ease-out",
        "hover:bg-accent focus:bg-accent",
        "dark:hover:bg-[rgba(255,255,255,0.06)]",
        inset && "pl-8",
        className
      )}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto h-4 w-4 opacity-50" />
    </div>
  )
)
DropdownMenuSubTrigger.displayName = "DropdownMenuSubTrigger"

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuGroup,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuRadioGroup,
}
