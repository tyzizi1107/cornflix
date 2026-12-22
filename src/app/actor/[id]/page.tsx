import { ActorOpen } from "@/components/actor-open";
import { personFor } from "@/lib/actor-data";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props) {
  const person = await personFor((await params).id);
  return { title: `${person.name} · CornFlix` };
}

/**
 * Adresse de repli : la fiche acteur est une fenêtre. Ouverte directement par
 * son adresse, on affiche l'accueil et la fenêtre par-dessus.
 */
export default async function ActorPage({ params }: Props) {
  const id = (await params).id;
  const person = await personFor(id);
  return <ActorOpen id={id} name={person.name} />;
}
