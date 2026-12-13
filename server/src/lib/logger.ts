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
          'signedUrl',
          'imageUrl',
          '*.signedUrl',
          '*.imageUrl',
          'heightCm',
          'weightKg',
          'chestCm',
          'waistCm',
          'hipsCm',
          'height_cm',
          'weight_kg',
          'chest_cm',
          'waist_cm',
          'hips_cm',
          '*.heightCm',
          '*.weightKg',
          '*.chestCm',
          '*.waistCm',
          '*.hipsCm',
          '*.height_cm',
          '*.weight_cm',
          '*.chest_cm',
          '*.waist_cm',
          '*.hips_cm',
        ],
        censor: '[REDACTED]',
      },
    },
    destination,
  );
}

export const logger = createLogger();
