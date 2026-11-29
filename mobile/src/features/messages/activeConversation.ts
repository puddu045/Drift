// Tracks which conversation's ChatScreen is currently mounted, so the
// global inbox-badge logic (features/connections/preload.ts) can skip
// incrementing the unread count for a message that's already being read
// live — mirrors the server's own hasLiveDelivery check (which only
// suppresses the push notification, not the live badge-worthy event),
// done here on the client for the badge instead.
let activeConversationId: string | undefined;

export function setActiveConversation(conversationId: string): void {
  activeConversationId = conversationId;
}

/** Only clears if it's still this conversation — guards against a race
 * where a new ChatScreen's mount effect runs before the previous one's
 * unmount cleanup (React doesn't guarantee ordering across screens). */
export function clearActiveConversation(conversationId: string): void {
  if (activeConversationId === conversationId) activeConversationId = undefined;
}

export function getActiveConversation(): string | undefined {
  return activeConversationId;
}
