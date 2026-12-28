import { Suspense } from "react";
import { Workspace } from "@/components/workspace/workspace";

export default async function WorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense>
      <Workspace key={id} engagementId={id} />
    </Suspense>
  );
}
