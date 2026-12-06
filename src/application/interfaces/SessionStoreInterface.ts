import { ChatMessage } from "../../domain/chat/ChatMessage";

export interface SessionStoreInterface {
  getHistory(sessionId: string): ChatMessage[];
  append(sessionId: string, message: ChatMessage): void;
}
