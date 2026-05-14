import type { FastifyError, FastifyInstance } from 'fastify';
import { ZodError } from 'zod';

export type ProblemDetails = {
  type: string;
  title: string;
  status: number;
  detail?: string;
  [key: string]: unknown;
};

export class DomainError extends Error {
  constructor(
    public readonly type: string,
    public readonly title: string,
    public readonly status: number,
    public readonly detail?: string,
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(title);
  }

  toProblem(): ProblemDetails {
    return {
      type: this.type,
      title: this.title,
      status: this.status,
      ...(this.detail ? { detail: this.detail } : {}),
      ...this.extra,
    };
  }
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof DomainError) {
      reply.code(error.status).type('application/problem+json').send(error.toProblem());
      return;
    }

    if (error instanceof ZodError) {
      reply.code(400).type('application/problem+json').send({
        type: 'https://errors.kantyna.app/validation',
        title: 'Validation failed',
        status: 400,
        issues: error.issues,
      } satisfies ProblemDetails);
      return;
    }

    if (error.validation) {
      reply.code(400).type('application/problem+json').send({
        type: 'https://errors.kantyna.app/validation',
        title: 'Validation failed',
        status: 400,
        issues: error.validation,
      } satisfies ProblemDetails);
      return;
    }

    const status = error.statusCode ?? 500;
    if (status >= 500) {
      request.log.error({ err: error }, 'unhandled error');
    }
    reply.code(status).type('application/problem+json').send({
      type: 'https://errors.kantyna.app/internal',
      title: status >= 500 ? 'Internal server error' : error.message,
      status,
    } satisfies ProblemDetails);
  });
}
