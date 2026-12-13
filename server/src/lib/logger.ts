import pino from 'pino';

export function createLogger(destination?: pino.DestinationStream): pino.Logger {
  return pino(
    {
      level: process.env.NODE_ENV === 'test' ? 'silent' : 'info',
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'headers.authorization',
          'headers.cookie',
          'authorization',
          'cookie',
          'cookies',
          '*.authorization',
          '*.cookie',
          '*.cookies',
          'accessToken',
          'refreshToken',
          'token',
        ],
        censor: '[REDACTED]',
      },
    },
    destination,
  );
}

export const logger = createLogger();
