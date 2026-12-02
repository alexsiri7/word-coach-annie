import { redirectGameToLanding } from "@/lib/game-landing-redirect";

export default async function ManuscriptLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  await redirectGameToLanding(id);
  return children;
}
