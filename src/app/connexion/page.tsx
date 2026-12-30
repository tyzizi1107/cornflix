import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";
import { getSessionUser } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Connexion · CornFlix",
  description: "Connectez-vous à votre compte CornFlix.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const nextPath = (await searchParams).next === "/watch-party" ? "/watch-party" : "/";
  const user = await getSessionUser();
  if (user) redirect(nextPath);

  return (
    <AuthShell
      title="Bon retour."
      subtitle="Connectez-vous pour retrouver votre liste, votre progression et vos préférences."
    >
      <LoginForm nextPath={nextPath} />
    </AuthShell>
  );
}
