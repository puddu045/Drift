import { requestTranslation } from '@/lib/requestTranslation';
import { api } from '@/lib/api';

export type ReplyToPreview = { id: string; senderId: string; text: string | null };

export type Message = {
  id: string;
  conversationId: string;
  senderId: string;
  text: string;
  createdAt: string;
  deliveredAt: string | null;
  readAt: string | null;
  replyTo: ReplyToPreview | null;
};

export type ConversationSummary = {
  conversationId: string;
  otherUserId: string | null;
  lastMessage: Message | null;
};

export function listConversations() {
  return api.get<ConversationSummary[]>('/conversations');
}

export function listMessages(conversationId: string, cursor?: string) {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return api.get<{ messages: Message[]; nextCursor: string | null }>(
    `/conversations/${conversationId}/messages${query}`,
  );
}

export function sendMessage(conversationId: string, text: string, clientId?: string, replyToId?: string) {
  return api.post<Message>(`/conversations/${conversationId}/messages`, { text, clientId, replyToId });
}

/** Clears this conversation's unread-messages badge. */
export function markConversationRead(conversationId: string) {
  return api.patch<void>(`/conversations/${conversationId}/messages/read`);
}

export type Translation = { translatedText: string; language: string };

/** On-demand only — never called automatically, just from a "Translate" tap. */
export function translateMessage(conversationId: string, messageId: string) {
  return requestTranslation(`/conversations/${conversationId}/messages/${messageId}/translate`);
}
