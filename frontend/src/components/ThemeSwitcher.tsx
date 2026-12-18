"use client";

import { useState, useEffect } from "react";
import { useTheme } from "next-themes";
import { SunIcon, MoonIcon, Monitor } from "lucide-react";
import { Button } from "@/components/ui/button";
import { 
  DropdownMenu, 
  DropdownMenuContent, 
  DropdownMenuItem, 
  DropdownMenuTrigger 
} from "@/components/ui/dropdown-menu";

export default function ThemeSwitcher() {
  const [mounted, setMounted] = useState(false);
  const { theme, setTheme, resolvedTheme } = useTheme();

  useEffect(() => {
    setMounted(true);
  }, []);

  // Render a static placeholder during SSR to avoid hydration mismatch
  if (!mounted) {
    return (
      <Button 
        variant="ghost" 
        size="icon" 
        className="h-9 w-9 rounded-xl hover:bg-accent dark:hover:bg-[rgba(255,255,255,0.06)] transition-all duration-200"
      >
        <span className="sr-only">Toggle theme</span>
        <SunIcon className="h-[18px] w-[18px]" />
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button 
          variant="ghost" 
          size="icon" 
          className="h-9 w-9 rounded-xl hover:bg-accent dark:hover:bg-[rgba(255,255,255,0.06)] transition-all duration-200"
        >
          <span className="sr-only">Toggle theme</span>
          {theme === 'system' ? (
            <Monitor className="h-[18px] w-[18px]" />
          ) : resolvedTheme === 'dark' ? (
            <MoonIcon className="h-[18px] w-[18px]" />
          ) : (
            <SunIcon className="h-[18px] w-[18px]" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[140px]">
        <DropdownMenuItem 
          onClick={() => setTheme("light")}
          className={theme === 'light' ? 'bg-primary/10 text-primary dark:bg-[rgba(59,130,246,0.1)] dark:text-blue-400' : ''}
        >
          <SunIcon className="mr-2 h-4 w-4" />
          <span>Light</span>
        </DropdownMenuItem>
        <DropdownMenuItem 
          onClick={() => setTheme("dark")}
          className={theme === 'dark' ? 'bg-primary/10 text-primary dark:bg-[rgba(59,130,246,0.1)] dark:text-blue-400' : ''}
        >
          <MoonIcon className="mr-2 h-4 w-4" />
          <span>Dark</span>
        </DropdownMenuItem>
        <DropdownMenuItem 
          onClick={() => setTheme("system")}
          className={theme === 'system' ? 'bg-primary/10 text-primary dark:bg-[rgba(59,130,246,0.1)] dark:text-blue-400' : ''}
        >
          <Monitor className="mr-2 h-4 w-4" />
          <span>System</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
