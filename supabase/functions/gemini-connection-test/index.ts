import { createClient } from 'npm:@supabase/supabase-js@2'

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash'
const REQUEST_TIMEOUT_MS = 15_000
const TEST_PROMPT =
  'Respond with a brief one-sentence confirmation that DocuMind AI can reach the Gemini API.'

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string
      }>
    }
    finishReason?: string
  }>
  error?: {
    code?: number
    message?: string
    status?: string
  }
}

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  const configuredOrigins = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)

  const isLocalDevOrigin =
    origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')
  const isAllowedConfigured = configuredOrigins.includes(origin)

  const allowOrigin =
    isLocalDevOrigin || isAllowedConfigured
      ? origin
      : configuredOrigins[0] ?? 'http://localhost:5173'

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

function sanitizeErrorMessage(message: string, apiKey: string): string {
  let sanitized = message.trim()
  if (apiKey && sanitized.includes(apiKey)) {
    sanitized = sanitized.split(apiKey).join('[REDACTED]')
  }
  // Redact any Google API key pattern (AIza...) if echoed by upstream
  sanitized = sanitized.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]')
  return sanitized.slice(0, 400)
}

function classifyProviderFailure(
  providerStatus: number,
  googleMessage: string | undefined,
  googleStatus: string | undefined,
  model: string
): { httpStatus: number; humanMessage: string } {
  const detail = googleMessage ? `: ${googleMessage}` : '.'
  const statusTag = googleStatus ? ` [${googleStatus}]` : ''

  switch (providerStatus) {
    case 400:
      return {
        httpStatus: 400,
        humanMessage: `Gemini rejected the request as invalid (HTTP 400${statusTag}) for model "${model}"${detail}`,
      }
    case 401:
    case 403:
      return {
        httpStatus: 502,
        humanMessage: `Gemini authentication or project permission failed (HTTP ${providerStatus}${statusTag})${detail}`,
      }
    case 404:
      return {
        httpStatus: 404,
        humanMessage: `Gemini model or endpoint not found (HTTP 404${statusTag}) for model "${model}"${detail}`,
      }
    case 429:
      return {
        httpStatus: 429,
        humanMessage: `Gemini API quota or rate limit exceeded (HTTP 429${statusTag})${detail}`,
      }
    case 500:
    case 503:
      return {
        httpStatus: 502,
        humanMessage: `Gemini provider-side failure (HTTP ${providerStatus}${statusTag})${detail}`,
      }
    default:
      return {
        httpStatus: 502,
        humanMessage: `Gemini API upstream error (HTTP ${providerStatus}${statusTag}) for model "${model}"${detail}`,
      }
  }
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  })
}

Deno.serve(async (req: Request): Promise<Response> => {
  const corsHeaders = getCorsHeaders(req)

  // 1. CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders })
  }

  // 2. Enforce POST only
  if (req.method !== 'POST') {
    return jsonResponse(
      { success: false, error: 'Method not allowed. Use POST.' },
      405,
      corsHeaders
    )
  }

  // 3. Validate optional JSON body if non-empty
  const rawBody = await req.text()
  if (rawBody.trim().length > 0) {
    try {
      JSON.parse(rawBody)
    } catch {
      return jsonResponse(
        { success: false, error: 'Invalid JSON request body.' },
        400,
        corsHeaders
      )
    }
  }

  // 4. Require Authorization Bearer token
  const authHeader = req.headers.get('Authorization')
  if (!authHeader || !authHeader.startsWith('Bearer ') || authHeader.length <= 7) {
    return jsonResponse(
      { success: false, error: 'Missing or invalid Authorization header.' },
      401,
      corsHeaders
    )
  }

  // 5. Verify Supabase server environment (URL + public anon key only; never service_role)
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse(
      { success: false, error: 'Supabase environment is not configured on the server.' },
      500,
      corsHeaders
    )
  }

  // 6. Verify authenticated Supabase user using incoming JWT
  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: { Authorization: authHeader },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return jsonResponse(
      { success: false, error: 'Authentication required. Please sign in with a valid session.' },
      401,
      corsHeaders
    )
  }

  // 7. Read Gemini secret & configurable model
  const geminiApiKey = Deno.env.get('GEMINI_API_KEY')
  if (!geminiApiKey) {
    return jsonResponse(
      { success: false, error: 'GEMINI_API_KEY secret is not configured on the server.' },
      500,
      corsHeaders
    )
  }

  const geminiModel = Deno.env.get('GEMINI_MODEL')?.trim() || DEFAULT_GEMINI_MODEL
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`

  // 8. Call Gemini with timeout handling (key sent via header, never in URL or logs)
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const geminiResponse = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': geminiApiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: TEST_PROMPT }],
          },
        ],
        generationConfig: {
          maxOutputTokens: 100,
          temperature: 0.2,
        },
      }),
      signal: controller.signal,
    })

    if (!geminiResponse.ok) {
      let parsedError: GeminiGenerateResponse['error'] | undefined
      let rawText = ''
      try {
        rawText = await geminiResponse.text()
        if (rawText.trim()) {
          const parsed = JSON.parse(rawText) as GeminiGenerateResponse
          parsedError = parsed.error
        }
      } catch {
        // Upstream error body was not JSON
      }

      const safeGoogleMessage = parsedError?.message
        ? sanitizeErrorMessage(parsedError.message, geminiApiKey)
        : rawText.trim()
          ? sanitizeErrorMessage(rawText, geminiApiKey)
          : undefined

      const { httpStatus, humanMessage } = classifyProviderFailure(
        geminiResponse.status,
        safeGoogleMessage,
        parsedError?.status,
        geminiModel
      )

      return jsonResponse(
        {
          success: false,
          model: geminiModel,
          providerStatus: geminiResponse.status,
          providerCode: parsedError?.code ?? null,
          providerErrorStatus: parsedError?.status ?? null,
          error: humanMessage,
        },
        httpStatus,
        corsHeaders
      )
    }

    const payload = (await geminiResponse.json()) as GeminiGenerateResponse
    const generatedText = payload.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim()

    if (!generatedText) {
      const finishReason = payload.candidates?.[0]?.finishReason
      return jsonResponse(
        {
          success: false,
          error: finishReason
            ? `Gemini returned no text output (finishReason: ${finishReason}).`
            : 'Gemini returned an empty response.',
        },
        502,
        corsHeaders
      )
    }

    return jsonResponse(
      {
        success: true,
        model: geminiModel,
        response: generatedText,
        authenticatedUserId: user.id,
      },
      200,
      corsHeaders
    )
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return jsonResponse(
        {
          success: false,
          error: 'Gemini API request timed out. Please try again.',
        },
        504,
        corsHeaders
      )
    }

    return jsonResponse(
      {
        success: false,
        error: 'Failed to reach Gemini API.',
      },
      502,
      corsHeaders
    )
  } finally {
    clearTimeout(timeoutId)
  }
})
