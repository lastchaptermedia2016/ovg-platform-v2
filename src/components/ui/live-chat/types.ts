export interface ConversationSummary {
  id: string;
  label: string;
  lastMessageAt: string | null;
  messageCount: number;
  lastReadAt: string | null;
  hasUnread: boolean;
  muteState?: {
    isAiMuted: boolean;
    isHumanTakingOver: boolean;
    scheduledReenableAt: string | null;
  };
}

export interface ChatMessage {
  id: string;
  tenant_id: string;
  sender_id: string | null;
  message: string;
  created_at: string;
  role: 'visitor' | 'agent' | 'assistant';
  channel: 'widget' | 'system';
  conversation_id: string;
}

export interface LiveChatInboxProps {
  tenantId: string;
  accessToken?: string | null;
  /** Shown under the empty inbox, such as a button that opens a test chat. */
  emptyAction?: import('react').ReactNode;
}
