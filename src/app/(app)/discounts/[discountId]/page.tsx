"use client";

import { useParams } from "next/navigation";
import { PageGuard } from "@/components/layout/page-guard";
import { DiscountDetailView } from "@/components/discounts/discount-detail";

export default function DiscountDetailPage() {
  return (
    <PageGuard can={(p) => p.canOpen("/discounts")} what="Discount" requires="order:read (platform-wide)">
      <DiscountRoute />
    </PageGuard>
  );
}

function DiscountRoute() {
  const params = useParams<{ discountId: string }>();
  // Keyed so moving between two discounts resets the tabs and dialogs.
  return <DiscountDetailView key={params.discountId} discountId={params.discountId} />;
}
