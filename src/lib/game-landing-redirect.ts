import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";

/** A GAME project has no manuscript, so its manuscript pages lead to the project's game landing. */
export async function redirectGameToLanding(projectId: string): Promise<void> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { projectType: true },
  });
  if (project?.projectType === "GAME") redirect(`/project/${projectId}`);
}
