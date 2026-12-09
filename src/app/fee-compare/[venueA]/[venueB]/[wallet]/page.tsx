import { notFound, permanentRedirect } from "next/navigation";

const VALID_SLUGS = ["hyperliquid", "gains", "dydx", "gmx-v2", "paradex", "edgex"];

type Props = { params: Promise<{ venueA: string; venueB: string; wallet: string }> };

export default async function FeeCompareWalletPage({ params }: Props) {
  const { venueA, venueB } = await params;
  if (
    !VALID_SLUGS.includes(venueA) ||
    !VALID_SLUGS.includes(venueB) ||
    venueA === venueB
  ) {
    notFound();
  }
  permanentRedirect(`/fee-compare?${new URLSearchParams({ venueA, venueB })}`);
}
