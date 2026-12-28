import { INTEGRATION_TOOL_BY_NAME, type FunctionCall, type ToolDefinition } from './integration-tools';
import { searchTenantCatalog, type CatalogServiceDeps } from '@/core/catalog/catalog-service';
import { formatCatalogAnswer, formatCatalogFailure } from '@/core/catalog/format';
import { CatalogError } from '@/core/catalog/types';

// ────────────────────────────────────────────────────────────────────
// Integration Tool Execution Handlers
// ────────────────────────────────────────────────────────────────────
// Each handler validates its arguments, returns a human-readable result for
// TTS / UI, and NEVER throws. search_catalog reads the tenant's real store
// (read-only). book_appointment and capture_crm_lead are still scaffolds
// that log the processed payload until their connectors are built.

export interface ToolExecutionResult {
  ok: boolean;
  /** Human-readable confirmation surfaced to the user. */
  message: string;
  /** Structured detail for downstream logging / audit. */
  detail?: Record<string, unknown>;
}

function str(value: unknown, fallback = ''): string {
  if (value == null) return fallback;
  return String(value);
}

/** Server-side context the dispatcher hands every tool. */
export interface IntegrationToolContext {
  tenantId: string | null;
  /** The tenant's saved `widget_config.integrations` (secrets still encrypted). */
  integrations: Record<string, Record<string, unknown>> | null | undefined;
  /** Test seam for the catalog service. */
  catalogDeps?: CatalogServiceDeps;
}

async function searchCatalog(
  call: FunctionCall,
  ctx: IntegrationToolContext
): Promise<ToolExecutionResult> {
  const query = str(call.arguments?.query).trim();
  if (query === '') {
    return { ok: false, message: 'Which product should I look up?' };
  }
  try {
    const result = await searchTenantCatalog(
      {
        tenantId: ctx.tenantId ?? '',
        config: ctx.integrations?.['live-inventory'],
        query,
      },
      ctx.catalogDeps
    );
    return {
      ok: true,
      message: formatCatalogAnswer(query, result),
      detail: { query, outcome: result.outcome, products: result.products },
    };
  } catch (err) {
    const kind = err instanceof CatalogError ? err.kind : 'unreachable';
    // Never log the query text or credentials: only the failure kind.
    console.warn('[integration-tool:search_catalog] lookup failed:', kind);
    return { ok: false, message: formatCatalogFailure(err), detail: { query, error: kind } };
  }
}

function asTool(def: ToolDefinition, call: FunctionCall): ToolExecutionResult {
  const args = call.arguments ?? {};
  switch (def.name) {
    case 'book_appointment': {
      const name = str(args.name, 'the client');
      const date = str(args.date, 'the requested date');
      const time = str(args.time, 'the requested time');
      const email = str(args.email);
      const message = `Booking created for ${name} at ${time} on ${date}${
        email ? ` (confirmation to ${email})` : ''
      }.`;
      // Mock execution log — replace with real calendar connector later.
      console.info('[integration-tool:book_appointment]', message);
      return { ok: true, message, detail: { ...args } };
    }
    case 'capture_crm_lead': {
      const name = str(args.name, 'a new lead');
      const email = str(args.email);
      const notes = str(args.notes);
      const message = `Captured lead "${name}"${email ? ` (${email})` : ''} into your CRM${
        notes ? ` with notes: ${notes}` : ''
      }.`;
      console.info('[integration-tool:capture_crm_lead]', message);
      return { ok: true, message, detail: { ...args } };
    }
    default:
      return { ok: false, message: `Unknown integration tool "${def.name}".` };
  }
}

/**
 * Execute a single LLM-emitted function call for one tenant.
 * Returns a safe result whether or not the tool is known or the args valid.
 */
export async function executeIntegrationTool(
  call: FunctionCall,
  ctx: IntegrationToolContext
): Promise<ToolExecutionResult> {
  const def: ToolDefinition | undefined = INTEGRATION_TOOL_BY_NAME[call.name];
  if (!def) {
    return { ok: false, message: `No handler registered for tool "${call.name}".` };
  }
  try {
    if (def.name === 'search_catalog') return await searchCatalog(call, ctx);
    return asTool(def, call);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Tool execution failed';
    console.error('[integration-tool] execution error:', message);
    return { ok: false, message: 'I tried to run that integration but hit an error.' };
  }
}
