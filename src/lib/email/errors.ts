/** Raised at send time when EMAIL_* configuration is missing or invalid. */
export class EmailConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmailConfigError';
  }
}

/** Raised when the provider rejects a message or cannot be reached. */
export class EmailSendError extends Error {
  readonly provider: string;
  /** HTTP status from the provider, or null when the request never got a response. */
  readonly status: number | null;
  /** The provider's own error code, when it gave one. */
  readonly providerCode: string | null;

  constructor(
    message: string,
    details: { provider: string; status: number | null; providerCode: string | null; cause?: unknown },
  ) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = 'EmailSendError';
    this.provider = details.provider;
    this.status = details.status;
    this.providerCode = details.providerCode;
  }
}
