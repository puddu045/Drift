import { requestTranslation } from '@/lib/requestTranslation';
import { api } from '@/lib/api';

export type Encounter = {
  mode?: 'question' | 'feeling';
  similarity?: number | null;
  day: string;
  expiresAt: string;
  question: string;
  answer: string;
  status: 'waiting' | 'matched' | 'connected' | 'completed' | 'expired';
  encounterId: string | null;
  strangerAnswer: string | null;
  choseConnect: boolean;
  receivedRequest?: boolean;
  profile: { id: string; name: string; photoUrl: string | null; conversationId: string | null } | null;
};
export type DailyDestiny = {
  supportsFeelings?: boolean;
  day: string;
  question: string;
  nextQuestionAt: string;
  notifyDestiny: boolean;
  previousQuestions?: {questionId:string;text:string}[];
  acceptingAnswers: boolean;
  entry: Encounter | null;
};
export type DestinyField = 'question' | 'own' | 'stranger';

export const getTodayDestiny = () => api.get<DailyDestiny>('/destiny/today');
export const submitDestiny = (day: string, answer: string, previousQuestionId?:string, mode: 'question' | 'feeling' = 'question') =>
  api.post<DailyDestiny>('/destiny/answers', { day: day.slice(0, 10), answer, previousQuestionId, mode });
export const getEncounter = (id: string) => api.get<Encounter>(`/destiny/encounters/${id}`);
export const decideEncounter = (id: string, connect: boolean) =>
  api.post<Encounter>(`/destiny/encounters/${id}/decision`, { connect });
export const reportEncounter = (id: string, reason: string) =>
  api.post<void>(`/destiny/encounters/${id}/report`, { reason });
export const getDestinyHistory = (before?: string) => api.get<{ entries: Encounter[]; nextBefore: string | null }>(
  '/destiny/history' + (before ? `?before=${before.slice(0, 10)}` : ''),
);
export const translateDestiny = (field: DestinyField, encounterId?: string, previousQuestionId?:string) =>
  requestTranslation('/destiny/translate', { field, encounterId, previousQuestionId });
