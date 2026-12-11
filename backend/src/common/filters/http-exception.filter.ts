import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';

import type { Request, Response } from 'express';

type DatabaseError = { name?: string; code?: number; keyValue?: Record<string, unknown>; errors?: Record<string, { message?: string }> };

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();

    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();

    // Map well-known database errors to client errors instead of a generic 500
    // (GEN-13: consistent error responses). Values are never echoed back.
    const dbError = (exception ?? {}) as DatabaseError;
    let mapped: { status: number; message: string | string[] } | null = null;
    if (!(exception instanceof HttpException)) {
      if (dbError.code === 11000) {
        const fields = Object.keys(dbError.keyValue ?? {}).filter((key) => key !== 'hotelId' && key !== 'airlineId');
        mapped = {
          status: HttpStatus.CONFLICT,
          message: fields.length
            ? `A record with this ${fields.join(', ')} already exists`
            : 'A record with these details already exists',
        };
      } else if (dbError.name === 'CastError') {
        mapped = { status: HttpStatus.BAD_REQUEST, message: 'Invalid identifier or value' };
      } else if (dbError.name === 'ValidationError') {
        mapped = {
          status: HttpStatus.BAD_REQUEST,
          message: Object.values(dbError.errors ?? {}).map((error) => error.message ?? 'Invalid value'),
        };
      }
    }

    // Determine the HTTP status code
    const status = mapped?.status ?? (
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR);

    // Extract the error message
    const exceptionResponse =
      exception instanceof HttpException
        ? exception.getResponse()
        : null;

    const message = mapped?.message ?? (
      typeof exceptionResponse === 'string'
        ? exceptionResponse
        : exceptionResponse &&
            typeof exceptionResponse === 'object' &&
            'message' in exceptionResponse
          ? exceptionResponse.message
          : status === HttpStatus.INTERNAL_SERVER_ERROR
            ? 'Internal server error'
            : 'Request failed');

    if (status >= 500) {
      // Log server faults (without request bodies) so they can be diagnosed.
      this.logger.error(
        `${request.method} ${request.path} -> ${status}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    // Return a consistent error response
    response.status(status).json({
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      message,
    });
  }
}
