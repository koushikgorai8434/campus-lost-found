import type { Request, Response } from 'express'
import { supabaseAdmin } from '../config/supabase.js'

export async function checkDatabase(
  _req: Request,
  res: Response
): Promise<void> {
  try {
    const { data, error } = await supabaseAdmin
      .schema('public')
      .from('items')
      .select('id')
      .limit(1)

    if (error) {
      console.error('Database connectivity check failed.')
      res.status(503).json({
        success: false,
        message: 'Database connection check failed',
        timestamp: new Date().toISOString(),
      })
      return
    }

    res.status(200).json({
      success: true,
      message: 'Database connection is healthy',
      hasRecords: (data?.length ?? 0) > 0,
      timestamp: new Date().toISOString(),
    })
  } catch {
    console.error('Database connectivity check encountered an unexpected error.')
    res.status(503).json({
      success: false,
      message: 'Database connection check failed',
      timestamp: new Date().toISOString(),
    })
  }
}
