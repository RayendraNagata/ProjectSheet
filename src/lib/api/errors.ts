import type { EngineErrorCode } from '@/engine';
import type { DomainError, SheetWarning } from '@/lib/sheet/ops';

export type ErrorCode =
  | EngineErrorCode
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'VERSION_CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'READ_ONLY_CELL'
  | 'INVALID_CELL_VALUE'
  | 'PRIMARY_COLUMN_REQUIRED'
  | 'DUPLICATE_COLUMN_NAME'
  | 'INVALID_COLUMN_MAPPING'
  | 'PREDECESSOR_COLUMN_EXISTS'
  | 'IMPORT_PARSE_FAILED'
  | 'INTERNAL_ERROR';

export type ApiWarning = SheetWarning;

export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
}

export function errorCodeToHttpStatus(code: ErrorCode): number {
  switch (code) {
    case 'VALIDATION_ERROR':
      return 400;
    case 'NOT_FOUND':
      return 404;
    case 'VERSION_CONFLICT':
      return 409;
    case 'PAYLOAD_TOO_LARGE':
      return 413;
    case 'INTERNAL_ERROR':
      return 500;
    case 'CYCLE_DEPENDENCY':
    case 'CYCLE_HIERARCHY':
    case 'SELF_DEPENDENCY':
    case 'DUPLICATE_DEPENDENCY':
    case 'DEPENDENCY_ANCESTOR_DESCENDANT':
    case 'PARENT_CANNOT_BE_SUCCESSOR':
    case 'UNKNOWN_ROW':
    case 'END_BEFORE_START':
    case 'INVALID_DATE':
    case 'INVALID_DURATION':
    case 'INVALID_CALENDAR':
    case 'INVALID_PREDECESSOR_REF':
    case 'UNSUPPORTED_DEPENDENCY_TYPE':
    case 'READ_ONLY_CELL':
    case 'INVALID_CELL_VALUE':
    case 'PRIMARY_COLUMN_REQUIRED':
    case 'DUPLICATE_COLUMN_NAME':
    case 'INVALID_COLUMN_MAPPING':
    case 'PREDECESSOR_COLUMN_EXISTS':
    case 'IMPORT_PARSE_FAILED':
      return 422;
    default: {
      const _exhaustive: never = code;
      return _exhaustive;
    }
  }
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(
    code: ErrorCode,
    message: string,
    details?: unknown,
    status = errorCodeToHttpStatus(code),
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }

  static fromDomainError(err: DomainError): AppError {
    return new AppError(err.code, err.message, err.details);
  }
}
