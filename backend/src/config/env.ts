import dotenv from 'dotenv'
import { z } from 'zod'

dotenv.config()

function parseCommaList(raw?: string): string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
}

const envSchema = z
  .object({
    PORT: z.coerce.number().int().positive().default(5000),
    CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
    NODE_ENV: z.string().min(1).default('development'),
    TRUST_PROXY: z.enum(['true', 'false']).default('false'),
    SUPABASE_URL: z.url('SUPABASE_URL must be a valid URL'),
    SUPABASE_PUBLISHABLE_KEY: z
      .string()
      .min(1, 'SUPABASE_PUBLISHABLE_KEY is required'),
    SUPABASE_SECRET_KEY: z.string().min(1, 'SUPABASE_SECRET_KEY is required'),
    ALLOWED_EMAIL_DOMAINS: z.string().optional().default(''),
    AI_PROVIDER: z.enum(['none', 'openai', 'gemini']).default('none'),
    AI_API_KEY: z.string().optional().default(''),
    AI_MODEL: z.string().optional().default(''),
    N8N_WEBHOOK_URL: z.string().optional().default(''),
    N8N_WEBHOOK_SECRET: z.string().optional().default(''),
    EMAIL_PROVIDER: z.enum(['none', 'resend']).default('none'),
    EMAIL_API_KEY: z.string().optional().default(''),
    EMAIL_FROM: z.string().optional().default(''),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      if (!data.SUPABASE_URL.startsWith('https://')) {
        ctx.addIssue({
          code: 'custom',
          path: ['SUPABASE_URL'],
          message: 'SUPABASE_URL must use https:// in production',
        })
      }

      const origins = parseCommaList(data.CORS_ORIGIN)
      if (origins.some((origin) => !origin.startsWith('https://'))) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGIN'],
          message: 'CORS_ORIGIN entries must use https:// in production',
        })
      }

      if (
        data.N8N_WEBHOOK_URL &&
        !data.N8N_WEBHOOK_URL.startsWith('https://')
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['N8N_WEBHOOK_URL'],
          message: 'N8N_WEBHOOK_URL must use https:// in production',
        })
      }
    }
  })

export interface AppEnv {
  port: number
  corsOrigins: string[]
  nodeEnv: string
  trustProxy: boolean
  supabaseUrl: string
  supabasePublishableKey: string
  supabaseSecretKey: string
  allowedEmailDomains: string[]
  aiProvider: 'none' | 'openai' | 'gemini'
  aiApiKey: string
  aiModel: string
  n8nWebhookUrl: string
  n8nWebhookSecret: string
  emailProvider: 'none' | 'resend'
  emailApiKey: string
  emailFrom: string
}

export function parseEnvConfig(rawEnv: Record<string, string | undefined>): AppEnv {
  const parsedEnv = envSchema.safeParse(rawEnv)

  if (!parsedEnv.success) {
    const missingOrInvalid = parsedEnv.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ')
    throw new Error(`Invalid environment configuration: ${missingOrInvalid}`)
  }

  return {
    port: parsedEnv.data.PORT,
    corsOrigins: parsedEnv.data.CORS_ORIGIN.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    nodeEnv: parsedEnv.data.NODE_ENV,
    trustProxy: parsedEnv.data.TRUST_PROXY === 'true',
    supabaseUrl: parsedEnv.data.SUPABASE_URL,
    supabasePublishableKey: parsedEnv.data.SUPABASE_PUBLISHABLE_KEY,
    supabaseSecretKey: parsedEnv.data.SUPABASE_SECRET_KEY,
    allowedEmailDomains: parseCommaList(parsedEnv.data.ALLOWED_EMAIL_DOMAINS),
    aiProvider: parsedEnv.data.AI_PROVIDER,
    aiApiKey: parsedEnv.data.AI_API_KEY.trim(),
    aiModel: parsedEnv.data.AI_MODEL.trim(),
    n8nWebhookUrl: parsedEnv.data.N8N_WEBHOOK_URL.trim(),
    n8nWebhookSecret: parsedEnv.data.N8N_WEBHOOK_SECRET.trim(),
    emailProvider: parsedEnv.data.EMAIL_PROVIDER,
    emailApiKey: parsedEnv.data.EMAIL_API_KEY.trim(),
    emailFrom: parsedEnv.data.EMAIL_FROM.trim(),
  }
}

export const env = parseEnvConfig(process.env)
