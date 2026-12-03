"use client";

import { useCallback, useEffect, useRef } from "react";

type InboxAutoScrollProps = {
  containerId: string;
  bottomId: string;
  depsKey: string;
  scopeKey?: string;
  pageKey?: string;
  isViewingNewest?: boolean;
};
const readingPositions = new Map<string, number>();

export function InboxAutoScroll({
  containerId,
  bottomId,
  depsKey,
  scopeKey,
  pageKey = "newest",
  isViewingNewest = true,
}: InboxAutoScrollProps): null {
  const nearBottom = useRef(true);
  const scrollRevision = useRef(0);
  const previousPage = useRef<string | null>(null);
  const messageBottom = useCallback(
    (container: HTMLElement) => {
      const anchor = document.getElementById(bottomId);
      return anchor
        ? anchor.getBoundingClientRect().top -
            container.getBoundingClientRect().top +
            container.scrollTop
        : container.scrollHeight;
    },
    [bottomId],
  );
  const positionKey = `${scopeKey ?? depsKey.split(":")[0]}:${pageKey}`;
  useEffect(() => {
    const container = document.getElementById(containerId);
    if (!container) return;
    const onScroll = () => {
      scrollRevision.current += 1;
      nearBottom.current =
        Math.abs(
          messageBottom(container) -
            container.clientHeight -
            container.scrollTop,
        ) < 100;
      readingPositions.set(positionKey, container.scrollTop);
      while (readingPositions.size > 100) {
        const key = readingPositions.keys().next().value;
        if (key) readingPositions.delete(key);
        else break;
      }
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      readingPositions.set(positionKey, container.scrollTop);
      container.removeEventListener("scroll", onScroll);
    };
  }, [containerId, messageBottom, positionKey]);

  useEffect(() => {
    const container = document.getElementById(containerId);
    if (!container) return;
    const openingPage = previousPage.current !== positionKey;
    previousPage.current = positionKey;
    if (!openingPage && (!isViewingNewest || !nearBottom.current)) return;
    const saved = openingPage ? readingPositions.get(positionKey) : undefined;
    const revision = scrollRevision.current;
    const frame = requestAnimationFrame(() => {
      if (scrollRevision.current !== revision) return;
      container.scrollTop =
        saved ??
        (isViewingNewest
          ? Math.max(0, messageBottom(container) - container.clientHeight)
          : 0);
      nearBottom.current =
        Math.abs(
          messageBottom(container) -
            container.clientHeight -
            container.scrollTop,
        ) < 100;
    });
    return () => cancelAnimationFrame(frame);
  }, [containerId, messageBottom, depsKey, positionKey, isViewingNewest]);
  return null;
}
