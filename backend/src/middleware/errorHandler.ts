import type { NextFunction, Request, Response } from 'express'

export interface AppError extends Error {
  statusCode?: number
}

export function notFoundHandler(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const error: AppError = new Error(`Route not found: ${req.method} ${req.originalUrl}`)
  error.statusCode = 404
  next(error)
}

export function errorHandler(
  err: AppError,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  const statusCode = err.statusCode ?? 500
  const message =
    statusCode >= 500 ? 'Internal server error' : err.message || 'Request failed'

  if (statusCode >= 500) {
    console.error(err)
  }

  res.status(statusCode).json({
    success: false,
    message,
  })
}
