"use client";

import Link from "next/link";
import type { Route } from "next";
import { usePathname, useSearchParams } from "next/navigation";
import { forwardRef, Suspense, type ComponentProps, type Ref } from "react";
import { publicEstimateHref } from "@/lib/homepage-quote";

type Props = Omit<ComponentProps<typeof Link>, "href">;
function EstimateLink({
  anchorRef,
  ...props
}: Props & { anchorRef: Ref<HTMLAnchorElement> }) {
  const pathname = usePathname();
  const search = useSearchParams();
  return (
    <Link
      {...props}
      ref={anchorRef}
      href={
        publicEstimateHref(
          pathname,
          new URLSearchParams(search.toString()),
        ) as Route
      }
    />
  );
}
export const PublicEstimateLink = forwardRef<HTMLAnchorElement, Props>(
  function PublicEstimateLink(props, ref) {
    return (
      <Suspense fallback={<Link {...props} ref={ref} href="/book" />}>
        <EstimateLink {...props} anchorRef={ref} />
      </Suspense>
    );
  },
);
