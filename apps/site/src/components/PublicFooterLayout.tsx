"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export function PublicFooterLayout({
  children,
  compact,
}: {
  children: ReactNode;
  compact: ReactNode;
}) {
  const pathname = usePathname();
  return pathname === "/book" ||
    pathname === "/bookdemo" ||
    pathname.startsWith("/book/") ||
    pathname.startsWith("/quote")
    ? compact
    : children;
}
