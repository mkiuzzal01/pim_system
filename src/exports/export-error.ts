export enum ExportErrorType {
  NETWORK = 'NETWORK',
  AUTH = 'AUTH',
  RATE_LIMIT = 'RATE_LIMIT',
  VALIDATION = 'VALIDATION',
  INTERNAL = 'INTERNAL',
}

export function classifyError(error: any): ExportErrorType {
  const msg = error.message?.toLowerCase() || '';
  const status = error.response?.status;

  if (status === 401 || status === 403) return ExportErrorType.AUTH;
  if (status === 429) return ExportErrorType.RATE_LIMIT;
  if (status >= 400 && status < 500) return ExportErrorType.VALIDATION;
  if (msg.includes('timeout') || msg.includes('econnrefused') || msg.includes('enotfound'))
    return ExportErrorType.NETWORK;
  return ExportErrorType.INTERNAL;
}
