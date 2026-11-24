"use client";

import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConversationEditor } from "@/components/conversation-editor/conversation-editor";

export default function ConversationPage({ params }: { params: Promise<{ id: string; conversationId: string }> }) {
  const { id: projectId, conversationId } = use(params);
  const router = useRouter();
  const [refused, setRefused] = useState(false);

  const back = () => {
    if (refused && !window.confirm("The last save was refused, so your recent edits are not saved. Leave and lose them?")) return;
    router.push(`/project/${projectId}/conversations`);
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <header className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-surface-raised flex-shrink-0">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={back}
          aria-label="Back to conversations"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-2">
          <MessagesSquare className="h-4 w-4 text-text-muted" />
          <h1 className="text-sm font-medium">{conversationId}</h1>
        </div>
      </header>
      <div className="flex-1 overflow-hidden">
        <ConversationEditor projectId={projectId} conversationId={conversationId} onRefusedChange={setRefused} />
      </div>
    </div>
  );
}
