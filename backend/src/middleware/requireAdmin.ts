import type { NextFunction, Request, Response } from 'express'

export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.user) {
    res.status(401).json({
      success: false,
      message: 'Authentication required',
    })
    return
  }

  if (!req.user.isAdmin) {
    res.status(403).json({
      success: false,
      message: 'Administrator privileges required',
    })
    return
  }

  next()
}
