import Link from "next/link";
import { ProviderLogo } from "@/components/provider-logo";
import { servedProductSlug } from "@/lib/served-products";

export function TradingAppLink({
  slug,
  name,
  productSlugs,
}: {
  slug: string;
  name: string;
  productSlugs: readonly string[];
}) {
  const productPage = servedProductSlug(slug, productSlugs);
  const logo = <ProviderLogo slug={slug} name={name} size={18} />;
  if (!productPage) {
    return (
      <span className="inline-flex items-center gap-2 font-medium text-ink">
        {logo}
        {name}
      </span>
    );
  }
  return (
    <Link
      href={`/products/${productPage}#trading-app`}
      className="inline-flex items-center gap-2 group"
    >
      {logo}
      <span className="font-medium text-ink group-hover:underline underline-offset-2">
        {name}
      </span>
    </Link>
  );
}
