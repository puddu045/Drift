import { z } from 'zod';

export const conversationRefSchema = z.object({ conversationId: z.uuid() });
export type ConversationRef = z.infer<typeof conversationRefSchema>;

export const typingSchema = z.object({ conversationId: z.uuid(), isTyping: z.boolean() });
export type Typing = z.infer<typeof typingSchema>;
