export class AppError extends Error {
  constructor(message, statusCode = 500, errors = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.errors = errors;
  }
}

const PG_ERROR_MAP = {
  '22P02': { status: 400, message: 'Invalid input syntax.' },
  '23502': { status: 400, message: 'Missing required field.' },
  '23505': { status: 409, message: 'Resource already exists.' },
  '23514': { status: 400, message: 'Input violates field constraints.' },
  '42P01': {
    status: 503,
    message:
      'Database schema is not initialized. Run "npm run db:init" in server/.',
  },
  '28P01': {
    status: 503,
    message:
      'Database authentication failed. Check DATABASE_URL in server/.env.',
  },
  '3D000': {
    status: 503,
    message: 'Configured PostgreSQL database does not exist.',
  },
};

export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  // Malformed JSON request payload
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid JSON request payload.',
    });
  }

  if (err instanceof AppError) {
    const payload = {
      status: 'error',
      message: err.message,
    };
    if (err.errors) {
      payload.errors = err.errors;
    }
    return res.status(err.statusCode).json(payload);
  }

  if (err?.code && PG_ERROR_MAP[err.code]) {
    const mapped = PG_ERROR_MAP[err.code];
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }

  if (err?.code === 'ECONNREFUSED') {
    return res.status(503).json({
      status: 'error',
      message: 'PostgreSQL service is unreachable.',
    });
  }

  console.error('Unhandled server error:', err.message);
  return res.status(err.statusCode || 500).json({
    status: 'error',
    message: 'Internal server error.',
  });
}
