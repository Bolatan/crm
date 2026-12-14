// An error a route throws on purpose; the app error handler turns it into a clean JSON response.
export class DomainError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.name = 'DomainError';
    this.status = status;
    this.extra = extra;
  }
}
