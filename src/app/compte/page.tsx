import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountView } from "@/components/account/account-view";
import { getSessionUser } from "@/lib/auth";
import { cachedHomeLayout } from "@/lib/home-layout";
import { emptyLayout } from "@/lib/home-editor";
import { homeSectionOptions } from "@/lib/home-sections";

export const metadata: Metadata = {
  title: "Mon compte · CornFlix",
  description: "Gérez votre profil, vos préférences et la sécurité de votre compte CornFlix.",
};

const TABS = ["profil", "preferences", "securite"] as const;
type Tab = (typeof TABS)[number];

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/connexion?next=/compte");

  const params = await searchParams;
  const tab: Tab = TABS.includes(params.tab as Tab) ? (params.tab as Tab) : "profil";
  const layout = await cachedHomeLayout().catch(() => emptyLayout);

  return (
    <div className="mx-auto max-w-[1320px] px-4 pb-20 pt-24 sm:px-6 lg:px-10 lg:pt-28">
      <AccountView initialTab={tab} homeSectionOptions={homeSectionOptions(layout)} />
    </div>
  );
}
