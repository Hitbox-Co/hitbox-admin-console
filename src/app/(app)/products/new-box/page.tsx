"use client";

import { usePageChrome } from "@/components/layout/app-shell";
import { PageGuard } from "@/components/layout/page-guard";
import { BoxCreateForm } from "@/components/products/box-create-form";

/**
 * POST /admin/products/groups is globalOnly (drop:manage:global): only
 * HitBox admins create boxes, so everyone else is guarded out here.
 */
export default function NewBoxPage() {
  return (
    <PageGuard can={(p) => p.canManageCatalog()} what="Creating a box" requires="drop:manage:global">
      <NewBoxView />
    </PageGuard>
  );
}

function NewBoxView() {
  usePageChrome({
    title: "New box",
    description: "A drop made of other drops, sold as one product — for example a T-shirt and a key-chain.",
  });
  return <BoxCreateForm />;
}
