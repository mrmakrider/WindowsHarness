/**
 * server/validation/validate.js
 *
 * Express middleware factory: validates req.body against a Zod schema.
 * On failure, responds 400 with structured error details and stops the chain.
 */
import { ZodError } from 'zod';

export function validateBody(schema) {
  return (req, res, next) => {
    try {
      schema.parse(req.body);
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        return res.status(400).json({
          error: 'Validation failed',
          issues: err.errors.map(e => ({
            path: e.path.join('.'),
            message: e.message,
          })),
        });
      }
      next(err);
    }
  };
}
