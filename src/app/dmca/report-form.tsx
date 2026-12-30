"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";

const inputClass = "mt-2 w-full min-w-0 rounded-xl border border-line bg-bg px-3 py-3 text-sm text-ink outline-none focus:border-brand-2";
const categories = [
  { value: "copyright", label: "Droits d’auteur", detail: "Œuvre ou lien non autorisé" },
  { value: "followup", label: "Suivi ou contestation", detail: "Compléter ou faire réexaminer une demande" },
  { value: "other", label: "Autre signalement", detail: "Autre problème lié à un contenu" },
] as const;
type Category = (typeof categories)[number]["value"];

export function DmcaForm() {
  const [category, setCategory] = useState<Category>("copyright");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [reference, setReference] = useState("");
  const confirmation = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reference) {
      confirmation.current?.scrollIntoView({ block: "center", behavior: "instant" });
      confirmation.current?.focus({ preventScroll: true });
    }
  }, [reference]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/dmca", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...Object.fromEntries(data), confirmed: data.get("confirmed") === "on", goodFaith: data.get("goodFaith") === "on" }),
      });
      const result = await response.json();
      if (!response.ok || typeof result.reference !== "string") throw new Error(result.error || "Impossible d’envoyer votre demande.");
      setReference(result.reference);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible d’envoyer votre demande.");
    } finally { setPending(false); }
  }

  if (reference) return (
    <div ref={confirmation} tabIndex={-1} role="status" className="space-y-4 py-3 outline-none">
      <span className="inline-flex rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-400">Demande reçue</span>
      <h3 className="font-display text-2xl font-semibold">Signalement enregistré</h3>
      <p className="text-sm leading-6 text-muted">Votre demande a bien été transmise à l’administration de CornFlix. Conservez cette référence pour toute demande de suivi.</p>
      <p className="break-all rounded-xl border border-line bg-bg p-3 text-sm" data-selectable="true">Référence : <span className="font-mono">{reference}</span></p>
      <button type="button" className="text-sm text-brand-2 underline underline-offset-4" onClick={() => {setReference(""); setCategory("copyright");}}>Envoyer un autre signalement</button>
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-6">
      <div className="absolute -left-[9999px] h-px w-px overflow-hidden" aria-hidden="true">
        <label>Site web<input name="website" type="text" tabIndex={-1} autoComplete="off" /></label>
      </div>
      <fieldset disabled={pending} className="min-w-0 space-y-4">
        <legend className="mb-3 text-base font-semibold text-ink">Vos coordonnées</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium">Nom complet<input name="name" className={inputClass} autoComplete="name" required minLength={2} maxLength={120} /></label>
          <label className="block text-sm font-medium">Adresse e-mail<input name="email" className={inputClass} type="email" autoComplete="email" required maxLength={254} /></label>
        </div>
        <label className="block text-sm font-medium">Organisation <span className="font-normal text-muted">(facultatif)</span><input name="organization" className={inputClass} autoComplete="organization" maxLength={160} /></label>
      </fieldset>
      <fieldset disabled={pending} className="min-w-0 space-y-4 border-t border-line pt-5">
        <legend className="sr-only">Votre demande</legend>
        <h3 className="text-base font-semibold">Votre demande</h3>
        <div role="group" aria-label="Type de demande" className="grid gap-2 sm:grid-cols-3">
          {categories.map(option => <label key={option.value} className={`flex min-w-0 cursor-pointer items-start gap-2 rounded-xl border p-3 transition ${category === option.value ? "border-brand-2 bg-brand/10" : "border-line bg-bg hover:border-muted"}`}>
            <input name="category" type="radio" value={option.value} checked={category === option.value} onChange={() => setCategory(option.value)} className="mt-1 size-4 shrink-0 accent-brand" />
            <span className="min-w-0"><span className="block text-xs font-semibold leading-5 text-ink">{option.label}</span><span className="mt-1 block text-[11px] leading-4 text-muted">{option.detail}</span></span>
          </label>)}
        </div>
        {category === "copyright" && <label className="block text-sm font-medium">En qualité de<select name="role" className={inputClass} required defaultValue=""><option value="" disabled>Sélectionnez votre qualité</option><option value="owner">Titulaire des droits</option><option value="representative">Représentant autorisé</option></select></label>}
        {category === "followup" && <label className="block text-sm font-medium">Référence précédente <span className="font-normal text-muted">(facultatif)</span><input name="previousReference" className={inputClass} maxLength={120} placeholder="Numéro de référence du signalement" /></label>}
        <label className="block text-sm font-medium">Adresses des contenus sur CornFlix<textarea name="contentUrl" className={`${inputClass} min-h-24 resize-y`} placeholder="https://…" required maxLength={12000} /><span className="mt-1.5 block text-xs font-normal text-muted">Une adresse par ligne, jusqu’à 10 liens.</span></label>
        <label className="block text-sm font-medium">Œuvre ou contenu concerné<input name="work" className={inputClass} required minLength={2} maxLength={500} /></label>
        <label className="block text-sm font-medium">Description du signalement<textarea name="message" className={`${inputClass} min-h-36 resize-y`} required minLength={10} maxLength={5000} placeholder="Décrivez le contenu concerné, le motif de votre demande et les éléments utiles à son examen." /></label>
      </fieldset>
      <fieldset disabled={pending} className="min-w-0 space-y-3 border-t border-line pt-5">
        <legend className="sr-only">Confirmation et signature</legend>
        <h3 className="text-base font-semibold">Confirmation et signature</h3>
        <label className="flex items-start gap-3 rounded-xl border border-line bg-bg p-3 text-xs leading-5 text-muted"><input name="confirmed" type="checkbox" required className="mt-0.5 size-4 shrink-0 accent-brand" />{category === "copyright" ? "Je confirme être titulaire des droits concernés ou autorisé à agir au nom de leur titulaire." : "Je confirme que cette demande concerne un contenu ou une décision de CornFlix."}</label>
        <label className="flex items-start gap-3 rounded-xl border border-line bg-bg p-3 text-xs leading-5 text-muted"><input name="goodFaith" type="checkbox" required className="mt-0.5 size-4 shrink-0 accent-brand" />Je confirme que les informations communiquées sont exactes à ma connaissance et que cette demande est formulée de bonne foi.</label>
        <label className="block text-sm font-medium">Signature électronique<input name="signature" className={inputClass} required minLength={2} maxLength={120} placeholder="Saisissez votre nom complet" autoComplete="name" /></label>
      </fieldset>
      <p className="text-xs leading-5 text-muted">Les informations sont transmises à l’administration de CornFlix pour examiner votre demande. Consultez la <Link href="/confidentialite" className="underline underline-offset-2">politique de confidentialité</Link>.</p>
      {error && <p role="alert" className="rounded-xl border border-brand/40 bg-brand/10 p-3 text-sm text-brand-2">{error}</p>}
      <div className="flex justify-end"><button type="submit" disabled={pending} className="w-full rounded-xl bg-brand px-5 py-3 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-60 sm:w-auto">{pending ? "Envoi en cours…" : "Envoyer le signalement"}</button></div>
    </form>
  );
}
