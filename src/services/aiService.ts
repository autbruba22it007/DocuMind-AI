import { supabase, isSupabaseConfigured } from '../lib/supabase'
import type { ServiceResponse } from './types'

export interface GeminiConnectionTestResult {
  success: boolean
  model: string
  response: string
  authenticatedUserId?: string
}

export interface GeminiDiagnosticError {
  success?: false
  model?: string
  providerStatus?: number
  providerCode?: number | null
  providerErrorStatus?: string | null
  error?: string
}

export interface DocumentExtractionResult {
  success: boolean
  documentId: string
  extractionMethod?: string
  characterCount?: number
  pages?: number
  status?: string
  reconciled?: boolean
  partialSyncWarning?: string | null
}

export type AiAssistantRole = 'user' | 'assistant'

export interface AiConversationTurn {
  role: AiAssistantRole
  content: string
}

export interface AiCitation {
  documentId: string
  documentName: string
  excerpt: string
  page: number | null
}

export interface AiContextStats {
  scope: 'selected' | 'workspace'
  totalAvailableDocuments: number
  documentsConsidered: number
  documentsIncluded: number
  documentsOmitted: number
  truncatedDocuments: number
  totalContextChars: number
}

export interface AskDocumentsParams {
  organizationId: string
  question: string
  documentIds?: string[]
  conversationHistory?: AiConversationTurn[]
}

export interface AskDocumentsResult {
  success: boolean
  answer: string
  citations: AiCitation[]
  notFoundInDocuments: boolean
  model: string
  contextStats: AiContextStats
}

export type ComparisonCategory =
  | 'clause'
  | 'financial'
  | 'date'
  | 'obligation'
  | 'risk'
  | 'other'

export type ComparisonSeverity = 'high' | 'medium' | 'low'

export interface ComparisonDifference {
  category: ComparisonCategory
  severity: ComparisonSeverity
  title: string
  docAEvidence: string
  docBEvidence: string
  explanation: string
}

export interface ComparisonDocumentMeta {
  id: string
  name: string
  fileType: string
  pages: number
}

export interface ComparisonContextStats {
  docALengthChars: number
  docBLengthChars: number
  docASuppliedChars: number
  docBSuppliedChars: number
  docATruncated: boolean
  docBTruncated: boolean
}

export interface CompareDocumentsParams {
  organizationId: string
  documentAId: string
  documentBId: string
}

export interface CompareDocumentsResult {
  success: boolean
  documentA: ComparisonDocumentMeta
  documentB: ComparisonDocumentMeta
  executiveSummary: string
  differences: ComparisonDifference[]
  model: string
  contextStats: ComparisonContextStats
}

class AiService {
  async testGeminiConnection(): Promise<ServiceResponse<GeminiConnectionTestResult | null>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Supabase client is not configured in this environment.',
      }
    }

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession()

      if (sessionError || !session) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: 'An active authenticated session is required to test the Gemini connection.',
        }
      }

      const { data, error } = await supabase.functions.invoke<
        GeminiConnectionTestResult & { error?: string }
      >('gemini-connection-test', {
        body: {},
      })

      if (error) {
        // Attempt to extract structured sanitized diagnostic JSON from FunctionsHttpError context
        let detailedMessage = error.message || 'Edge Function invocation failed.'
        const errWithContext = error as { context?: Response }
        if (errWithContext.context && typeof errWithContext.context.json === 'function') {
          try {
            const body = (await errWithContext.context.json()) as GeminiDiagnosticError
            if (body?.error) {
              detailedMessage = body.error
            }
          } catch {
            // Fall back to default error message if body is not JSON
          }
        }

        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: detailedMessage,
        }
      }

      if (!data?.success || !data.response) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: data?.error || 'Gemini connection test returned an unexpected response.',
        }
      }

      return {
        data: {
          success: true,
          model: data.model,
          response: data.response,
          authenticatedUserId: data.authenticatedUserId,
        },
        status: 'success',
        isFromDatabase: false,
        error: null,
      }
    } catch (err) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unexpected error testing Gemini connection.',
      }
    }
  }

  async extractDocument(
    documentId: string,
    forceReprocess = false
  ): Promise<ServiceResponse<DocumentExtractionResult | null>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Supabase client is not configured in this environment.',
      }
    }

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession()

      if (sessionError || !session) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: 'An active authenticated session is required to extract document text.',
        }
      }

      const { data, error } = await supabase.functions.invoke<
        DocumentExtractionResult & { error?: string }
      >('extract-document', {
        body: { documentId, forceReprocess },
      })

      if (error) {
        let detailedMessage = error.message || 'Document extraction failed.'
        const errWithContext = error as { context?: Response }
        if (errWithContext.context && typeof errWithContext.context.json === 'function') {
          try {
            const body = (await errWithContext.context.json()) as { error?: string }
            if (body?.error) {
              detailedMessage = body.error
            }
          } catch {
            // Fall back to default error message
          }
        }

        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: detailedMessage,
        }
      }

      if (!data?.success) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: data?.error || 'Document extraction returned an unexpected response.',
        }
      }

      return {
        data,
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unexpected error during document extraction.',
      }
    }
  }

  /**
   * Sends a grounded question to the authenticated `ai-assistant` Edge Function.
   */
  async askDocuments(
    params: AskDocumentsParams
  ): Promise<ServiceResponse<AskDocumentsResult | null>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Supabase client is not configured in this environment.',
      }
    }

    const organizationId = params.organizationId?.trim() ?? ''
    const question = params.question?.trim() ?? ''

    if (!organizationId) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'An active organization is required to query documents.',
      }
    }

    if (!question) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Please enter a question for the AI Assistant.',
      }
    }

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession()

      if (sessionError || !session) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: 'An active authenticated session is required to use the AI Assistant.',
        }
      }

      const { data, error } = await supabase.functions.invoke<
        AskDocumentsResult & { error?: string }
      >('ai-assistant', {
        body: {
          organizationId,
          question,
          documentIds: params.documentIds?.length ? params.documentIds : undefined,
          conversationHistory: params.conversationHistory?.length
            ? params.conversationHistory
            : undefined,
        },
      })

      if (error) {
        let detailedMessage = error.message || 'AI Assistant request failed.'
        const errWithContext = error as { context?: Response }
        if (errWithContext.context && typeof errWithContext.context.json === 'function') {
          try {
            const body = (await errWithContext.context.json()) as { error?: string }
            if (body?.error) {
              detailedMessage = body.error
            }
          } catch {
            // Fall back to default error message
          }
        }

        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: detailedMessage,
        }
      }

      if (!data?.success || typeof data.answer !== 'string' || !data.contextStats) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: data?.error || 'AI Assistant returned an unexpected response.',
        }
      }

      return {
        data: {
          success: true,
          answer: data.answer,
          citations: Array.isArray(data.citations) ? data.citations : [],
          notFoundInDocuments: Boolean(data.notFoundInDocuments),
          model: data.model || 'gemini',
          contextStats: data.contextStats,
        },
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unexpected error querying AI Assistant.',
      }
    }
  }

  /**
   * Sends two authorized extracted documents to the `compare-documents` Edge Function.
   */
  async compareDocuments(
    params: CompareDocumentsParams
  ): Promise<ServiceResponse<CompareDocumentsResult | null>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Supabase client is not configured in this environment.',
      }
    }

    const organizationId = params.organizationId?.trim() ?? ''
    const documentAId = params.documentAId?.trim() ?? ''
    const documentBId = params.documentBId?.trim() ?? ''

    if (!organizationId || !documentAId || !documentBId) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Active organization and two documents are required for comparison.',
      }
    }

    if (documentAId === documentBId) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Select two different documents to compare.',
      }
    }

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession()

      if (sessionError || !session) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: 'An active authenticated session is required to compare documents.',
        }
      }

      const { data, error } = await supabase.functions.invoke<
        CompareDocumentsResult & { error?: string }
      >('compare-documents', {
        body: { organizationId, documentAId, documentBId },
      })

      if (error) {
        let detailedMessage = error.message || 'Document comparison failed.'
        const errWithContext = error as { context?: Response }
        if (errWithContext.context && typeof errWithContext.context.json === 'function') {
          try {
            const body = (await errWithContext.context.json()) as { error?: string }
            if (body?.error) {
              detailedMessage = body.error
            }
          } catch {
            // Fall back to default error message
          }
        }

        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: detailedMessage,
        }
      }

      if (
        !data?.success ||
        typeof data.executiveSummary !== 'string' ||
        !data.contextStats ||
        !data.documentA ||
        !data.documentB
      ) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: data?.error || 'Document comparison returned an unexpected response.',
        }
      }

      return {
        data: {
          success: true,
          documentA: data.documentA,
          documentB: data.documentB,
          executiveSummary: data.executiveSummary,
          differences: Array.isArray(data.differences) ? data.differences : [],
          model: data.model || 'gemini',
          contextStats: data.contextStats,
        },
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unexpected error comparing documents.',
      }
    }
  }
}

export const aiService = new AiService()
