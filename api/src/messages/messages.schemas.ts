import { z } from 'zod';

export const sendMessageSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  // Optional, generated client-side for optimistic UI — echoed back in the
  // message.created broadcast (not persisted; there's nothing to persist
  // it for) so the sender's own other listeners can match their
  // just-sent message exactly, rather than guessing by sender+text.
  clientId: z.string().trim().max(100).optional(),
  // Swipe-to-reply — must reference a message in the same conversation,
  // checked in MessagesService (Zod can only confirm the shape, not that).
  replyToId: z.uuid().optional(),
});
export type SendMessage = z.infer<typeof sendMessageSchema>;

export const idParamSchema = z.uuid();

export const messagesQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(30),
});
export type MessagesQuery = z.infer<typeof messagesQuerySchema>;
