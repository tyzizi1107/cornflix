import { redirect } from "next/navigation";
import { AdminNav } from "@/components/admin/admin-nav";
import { getSessionUser } from "@/lib/auth";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/connexion?next=/administration");
  if (user.role !== "admin") redirect("/compte");

  return (
    <div className="relative min-h-dvh">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[460px] bg-[radial-gradient(ellipse_at_top,rgba(165,17,32,0.2),transparent_65%)]" />
      <div className="relative mx-auto max-w-[1440px] px-4 pb-20 pt-24 sm:px-6 lg:px-10 lg:pt-28">
        <div className="grid items-start gap-6 lg:grid-cols-[256px_minmax(0,1fr)] xl:gap-8">
          <aside className="lg:sticky lg:top-24">
            <AdminNav user={{ name: user.name, email: user.email }} />
          </aside>
          <div className="min-w-0">{children}</div>
        </div>
      </div>
    </div>
  );
}
