export class AppError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}
export const fail = (code, message, extra) => { throw new AppError(code, message, extra); };
