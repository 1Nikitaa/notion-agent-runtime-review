export class AppError extends Error {
  constructor(public code: string, message: string, public httpStatus = 400) {
    super(message);
    this.name = new.target.name;
  }
}

export class ForbiddenError extends AppError {
  constructor(reason: string) {
    super("forbidden", reason, 403);
  }
}

export class NotFoundError extends AppError {
  constructor(what: string) {
    super("not_found", `${what} not found`, 404);
  }
}

export class ToolError extends AppError {
  constructor(message: string, public statusCode: number) {
    super("tool_error", message, 502);
  }
}
