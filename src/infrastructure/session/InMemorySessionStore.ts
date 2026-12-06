import { SessionStoreInterface } from "../../application/interfaces/SessionStoreInterface";
import { ChatMessage } from "../../domain/chat/ChatMessage";

export class InMemorySessionStore implements SessionStoreInterface {
  private sessions = new Map<string, ChatMessage[]>();

  constructor(private readonly maxMessages: number = 6) {}

  getHistory(sessionId: string): ChatMessage[] {
    return this.sessions.get(sessionId) ?? [];
  }

  append(sessionId: string, message: ChatMessage): void {
    const history = this.sessions.get(sessionId) ?? [];
    history.push(message);
    if (history.length > this.maxMessages) {
      history.splice(0, history.length - this.maxMessages);
    }
    this.sessions.set(sessionId, history);
  }
}
