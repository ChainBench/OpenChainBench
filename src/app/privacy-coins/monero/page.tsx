import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { isDevOnlyRoute } from "@/lib/removed-benches";
import { fetchPrivacyHub } from "@/lib/privacy-hub";
import { ASSET_PAGE } from "@/lib/privacy-view";
import { PrivacyAssetPage, assetMetadata, initialCase } from "@/components/privacy-coins/asset-page";

const ASSET = "XMR" as const;
export const revalidate = 300;

export async function generateMetadata(): Promise<Metadata> {
  // Gated on production: no Prometheus read for a page that 404s.
  if (isDevOnlyRoute(ASSET_PAGE[ASSET].path)) return {};
  const hub = await fetchPrivacyHub().catch(() => null);
  return assetMetadata(hub, ASSET);
}

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  if (isDevOnlyRoute(ASSET_PAGE[ASSET].path)) notFound();
  const initial = initialCase(await searchParams, ASSET);
  const hub = await fetchPrivacyHub().catch(() => null);
  return <PrivacyAssetPage hub={hub} asset={ASSET} initial={initial} />;
}
