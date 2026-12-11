import type { ReactNode } from "react";
import { OutboundLink } from "@/components/outbound-link";
import { getProviderRegistry, safeRegistryURL } from "@/data/provider-registry";

export function VenueSiteLink({
  slug,
  className = "hover:underline",
  children,
}: {
  slug: string;
  className?: string;
  children: ReactNode;
}) {
  const site = safeRegistryURL(getProviderRegistry(slug)?.url);
  if (!site) return <>{children}</>;
  return (
    <OutboundLink href={site} target="_blank" className={className}>
      {children}
    </OutboundLink>
  );
}
