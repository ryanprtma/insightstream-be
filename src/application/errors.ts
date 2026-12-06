export class AiServiceUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("AI service is unavailable");
    this.name = "AiServiceUnavailableError";
    if (cause instanceof Error) {
      this.cause = cause;
    }
  }
}

export class AiServiceResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiServiceResponseError";
  }
}
