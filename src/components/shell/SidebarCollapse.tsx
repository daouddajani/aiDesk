"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

const SidebarCollapseContext = createContext<{
  collapsed: boolean;
  // Full-window pages (data-wide) start with the menu as an icon strip.
  railExpanded: boolean;
  toggle: () => void;
} | null>(null);

export function SidebarCollapseProvider({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);

  const [railExpanded, setRailExpanded] = useState(false);

  const toggle = () =>
    document.querySelector("[data-wide]")
      ? setRailExpanded((prev) => !prev)
      : setCollapsed((prev) => !prev);

  return (
    <SidebarCollapseContext.Provider value={{ collapsed, railExpanded, toggle }}>
      {children}
    </SidebarCollapseContext.Provider>
  );
}

function useSidebarCollapse() {
  const ctx = useContext(SidebarCollapseContext);
  if (!ctx) {
    throw new Error(
      "useSidebarCollapse must be used within a SidebarCollapseProvider",
    );
  }
  return ctx;
}

export function CollapsibleSidebar({ children }: { children: ReactNode }) {
  const { collapsed, railExpanded } = useSidebarCollapse();

  return (
    <aside
      data-rail={railExpanded ? undefined : ""}
      className={`sticky top-0 hidden h-screen shrink-0 flex-col bg-surface transition-[width] duration-200 md:flex ${
        collapsed
          ? "md:w-0 md:overflow-hidden md:border-e-0"
          : "md:w-64 md:border-e md:border-border"
      } wide:md:border-e wide:md:border-border ${railExpanded ? "wide:md:w-64" : "wide:md:w-16"}`}
    >
      {children}
    </aside>
  );
}

export function SidebarToggleButton() {
  const { toggle } = useSidebarCollapse();

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label="Toggle sidebar"
      title="Toggle sidebar"
      className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border text-ink-sub hover:bg-surface-alt md:flex"
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <rect x="3" y="3" width="18" height="18" rx="2"></rect>
        <line x1="9" y1="3" x2="9" y2="21"></line>
      </svg>
    </button>
  );
}
