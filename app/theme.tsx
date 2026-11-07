import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "./fluid/ui/button";
import { Tooltip } from "./fluid/ui/tooltip";

const storageKey = "nta-theme";

// Apply a saved light preference before the first paint. The HTML defaults to
// dark, including when storage is unavailable.
export const restoreTheme = `try {
  if (localStorage.getItem(${JSON.stringify(storageKey)}) === "light") {
    document.documentElement.classList.remove("dark");
  }
} catch {}`;

export function ThemeToggle() {
  const [dark, setDark] = useState(true);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  function toggleTheme() {
    const nextDark = !dark;
    document.documentElement.classList.toggle("dark", nextDark);
    setDark(nextDark);
    try {
      localStorage.setItem(storageKey, nextDark ? "dark" : "light");
    } catch {
      // The toggle still works for the current visit.
    }
  }

  return (
    <Tooltip
      content={dark ? "Switch to light mode" : "Switch to dark mode"}
      side="left"
    >
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="min-h-11 min-w-11"
        aria-label="Dark mode"
        aria-pressed={dark}
        onClick={toggleTheme}
      >
        {dark ? <Sun aria-hidden /> : <Moon aria-hidden />}
      </Button>
    </Tooltip>
  );
}
