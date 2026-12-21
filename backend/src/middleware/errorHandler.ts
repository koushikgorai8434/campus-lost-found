import type { NextFunction, Request, Response } from 'express'

export interface AppError extends Error {
  statusCode?: number
  status?: number
  type?: string
  code?: string
}

export function notFoundHandler(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const error: AppError = new Error(
    `Route not found: ${req.method} ${req.originalUrl}`
  )
  error.statusCode = 404
  next(error)
}

export function errorHandler(
  err: AppError,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err.type === 'entity.too.large') {
    res.status(413).json({
      success: false,
      message: 'Request body is too large',
    })
    return
  }

  if (err.name === 'MulterError') {
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'Uploaded file exceeds the 5 MB size limit'
        : 'Invalid file upload request'
    res.status(400).json({
      success: false,
      message,
    })
    return
  }

  const statusCode = err.statusCode ?? err.status ?? 500
  const message =
    statusCode >= 500 ? 'Internal server error' : err.message || 'Request failed'

  if (statusCode >= 500) {
    console.error('Server error:', {
      name: err.name,
      message: err.message,
    })
  }

  res.status(statusCode).json({
    success: false,
    message,
  })
}
