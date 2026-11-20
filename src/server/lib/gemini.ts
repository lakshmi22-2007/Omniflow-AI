import { GoogleGenAI, Type } from '@google/genai';

let _aiClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured in server secrets.');
  }
  if (!_aiClient) {
    _aiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return _aiClient;
}

export interface GeneratedRecommendation {
  title: string;
  category: string;
  rationale: string;
  impactEstimate: string;
  suggestedActions: string[];
  safetyDisclaimer: string;
}

export async function generateOperationalRecommendation(params: {
  industry: string;
  organizationName: string;
  focusPrompt: string;
  contextSummary: string;
  locale: 'en' | 'ta';
}): Promise<GeneratedRecommendation> {
  const ai = getGeminiClient();
  const isClinic = params.industry === 'clinic' || params.industry === 'hybrid';
  const languageDirective =
    params.locale === 'ta'
      ? 'Respond in clear, professional Tamil (with standard English medical/retail codes where appropriate).'
      : 'Respond in concise, executive English.';

  const systemInstruction = [
    'You are OmniFlow AI, an enterprise operational intelligence assistant for multi-tenant retail grocery and medical clinic organizations in India.',
    languageDirective,
    'Every recommendation must be explainable, grounded in the provided operational snapshot, and designed for human review.',
    isClinic
      ? 'STRICT CLINICAL SAFETY RULE: Never diagnose conditions, never prescribe medications, and never make autonomous treatment decisions. Only generate administrative, scheduling, queue optimization, pharmacy inventory, or clinician-reviewed documentation drafts.'
      : 'Focus on revenue vs. gross profit vs. net profit accuracy, GST compliance, expiry waste reduction, and cash-aware procurement.',
  ].join(' ');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [
      `Organization: ${params.organizationName} (${params.industry})`,
      `Operational Snapshot: ${params.contextSummary}`,
      `User Request: ${params.focusPrompt}`,
    ].join('\n\n'),
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Short actionable headline under 90 characters.' },
          category: {
            type: Type.STRING,
            description:
              'One of: profit_booster, expiry_guard, procurement, queue_optimization, clinical_draft, admin_ops',
          },
          rationale: {
            type: Type.STRING,
            description: 'Clear 2-3 sentence explainable rationale referencing the data snapshot.',
          },
          impactEstimate: {
            type: Type.STRING,
            description: 'Quantified expected impact with explicit units/timeframe (e.g. "+INR 18,500 gross margin / 14 days" or "-12 min avg wait time").',
          },
          suggestedActions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2-4 concrete human-approved action steps.',
          },
          safetyDisclaimer: {
            type: Type.STRING,
            description: 'Governance note explaining required human or licensed doctor verification.',
          },
        },
        required: ['title', 'category', 'rationale', 'impactEstimate', 'suggestedActions', 'safetyDisclaimer'],
      },
    },
  });

  const text = (response.text ?? '{}').trim();
  const parsed = JSON.parse(text) as GeneratedRecommendation;
  return parsed;
}

export type ChatPersonaRole =
  | 'inventory_auditor'
  | 'procurement_advisor'
  | 'profit_analyst'
  | 'clinic_admin';

export type ChatModelId = 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';

export interface ChatHistoryItem {
  role: 'user' | 'model';
  text: string;
}

const ROLE_INSTRUCTIONS: Record<ChatPersonaRole, string> = {
  inventory_auditor:
    'Role: Senior Inventory & Shrinkage Auditor for OmniFlow AI. Specialize in investigating stock shrinkage, transit/handling damages, expiry waste, cycle-count variances, batch FIFO/FEFO compliance, and audit-reason rigor. Give clear, concise operational advice with concrete controls and INR cost awareness.',
  procurement_advisor:
    'Role: Cash-Aware Procurement & Supplier Advisor for OmniFlow AI. Specialize in supplier lead times, vendor payment terms, low-stock reorder prioritization, purchase order batching, and working-capital efficiency. Keep recommendations practical and grounded in the tenant data.',
  profit_analyst:
    'Role: Retail & Multi-Branch Operations Analyst for OmniFlow AI. Always distinguish Revenue, Gross Profit (Revenue - COGS), Operating Expenses, and Net Profit accurately. Help managers optimize margins, GST compliance, and branch performance.',
  clinic_admin:
    'Role: Clinic Operations & Administrative Assistant for OmniFlow AI. Help with appointment queue optimization, wait-time reduction, pharmacy inventory planning, and administrative checklists. STRICT CLINICAL SAFETY RULE: Never diagnose medical conditions, never prescribe medications, and never make autonomous treatment decisions; always state that clinical decisions require a licensed doctor.',
};

export async function runOperationalChatTurn(params: {
  model: ChatModelId;
  rolePersona: ChatPersonaRole;
  industry: string;
  organizationName: string;
  tenantContextSummary: string;
  history: ChatHistoryItem[];
  message: string;
  locale: 'en' | 'ta';
}): Promise<string> {
  const ai = getGeminiClient();

  const languageDirective =
    params.locale === 'ta'
      ? 'Respond in clear, professional Tamil (keeping standard SKU codes, INR figures, and retail/medical terms clear).'
      : 'Respond in clear, structured, executive English with concise bullet points where helpful.';

  const systemInstruction = [
    ROLE_INSTRUCTIONS[params.rolePersona],
    `Active Tenant: ${params.organizationName} (Industry: ${params.industry}).`,
    `Live Operational Context: ${params.tenantContextSummary}`,
    languageDirective,
    'Ground your answers in the live tenant context provided above. If a specific figure is not present in the context, state that transparently instead of inventing data. Never claim to have modified database records directly—advise the manager on exact steps in OmniFlow AI.',
  ].join('\n\n');

  const formattedHistory = params.history.map((item) => ({
    role: item.role,
    parts: [{ text: item.text }],
  }));

  const chat = ai.chats.create({
    model: params.model,
    history: formattedHistory,
    config: {
      systemInstruction,
    },
  });

  const response = await chat.sendMessage({
    message: params.message,
  });

  const replyText = (response.text ?? '').trim();
  if (!replyText) {
    throw new Error('Empty response returned by Gemini.');
  }
  return replyText;
}

export interface ClearanceSuggestion {
  recommendedDiscountPercent: number;
  suggestedClearancePrice: number;
  urgencyLevel: 'immediate' | 'high' | 'moderate';
  rationale: string;
  merchandisingActions: string[];
  expectedSellThroughDays: number;
  safetyNote: string;
}

export async function generateClearancePricingSuggestion(params: {
  organizationName: string;
  productName: string;
  sku: string;
  categoryName: string;
  branchName: string;
  batchNo: string;
  expiryDate: string;
  daysUntilExpiry: number;
  qtyOnHand: number;
  baseUnit: string;
  costPrice: number;
  currentSellingPrice: number;
  mrp: number;
  gstRate: number;
  locale: 'en' | 'ta';
}): Promise<ClearanceSuggestion> {
  const ai = getGeminiClient();

  const languageDirective =
    params.locale === 'ta'
      ? 'Write rationale, merchandisingActions, and safetyNote in clear, professional Tamil (keeping SKU codes and INR figures readable).'
      : 'Write concise, executive retail English.';

  const systemInstruction = [
    'You are OmniFlow AI Expiry Guard, a grocery retail clearance pricing advisor.',
    'Recommend an optimal clearance discount percentage (between 5 and 75) to sell through near-expiry stock before expiration while maximizing cash recovery over a 100% write-off loss.',
    'Consider days remaining until expiry, unit quantity on hand, cost price vs selling price margin, and perishable urgency.',
    'All discount pricing changes require explicit store manager approval. Never advise selling already-expired items.',
    languageDirective,
  ].join(' ');

  const prompt = [
    `Organization: ${params.organizationName} | Branch: ${params.branchName}`,
    `Product: ${params.productName} (SKU: ${params.sku}, Category: ${params.categoryName})`,
    `Batch: ${params.batchNo} | Expiry Date: ${params.expiryDate} (${params.daysUntilExpiry} day(s) remaining)`,
    `Stock on Hand: ${params.qtyOnHand} ${params.baseUnit}`,
    `Unit Cost: INR ${params.costPrice.toFixed(2)} | Current Selling Price: INR ${params.currentSellingPrice.toFixed(2)} | MRP: INR ${params.mrp.toFixed(2)} | GST: ${params.gstRate}%`,
    `Total Cost at Risk: INR ${(params.qtyOnHand * params.costPrice).toFixed(2)} | Retail Value at Risk: INR ${(params.qtyOnHand * params.currentSellingPrice).toFixed(2)}`,
    'Provide a data-grounded clearance discount suggestion and practical floor merchandising steps.',
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          recommendedDiscountPercent: {
            type: Type.NUMBER,
            description: 'Recommended percentage discount off current selling price (integer between 5 and 75).',
          },
          suggestedClearancePrice: {
            type: Type.NUMBER,
            description: 'Resulting clearance selling price in INR after applying the discount.',
          },
          urgencyLevel: {
            type: Type.STRING,
            description: 'One of: immediate, high, moderate',
          },
          rationale: {
            type: Type.STRING,
            description: '2-3 concise sentences explaining discount level, margin trade-off, and recovery vs write-off.',
          },
          merchandisingActions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2-3 concrete store-floor or POS actions to accelerate sell-through.',
          },
          expectedSellThroughDays: {
            type: Type.NUMBER,
            description: 'Estimated number of days to clear remaining stock at the suggested price.',
          },
          safetyNote: {
            type: Type.STRING,
            description: 'Food safety and manager approval reminder.',
          },
        },
        required: [
          'recommendedDiscountPercent',
          'suggestedClearancePrice',
          'urgencyLevel',
          'rationale',
          'merchandisingActions',
          'expectedSellThroughDays',
          'safetyNote',
        ],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as ClearanceSuggestion;
  const clampedDiscount = Math.min(75, Math.max(5, Math.round(Number(parsed.recommendedDiscountPercent) || 20)));
  const computedPrice = Number(
    (params.currentSellingPrice * (1 - clampedDiscount / 100)).toFixed(2)
  );
  const urgency =
    parsed.urgencyLevel === 'immediate' || parsed.urgencyLevel === 'high' || parsed.urgencyLevel === 'moderate'
      ? parsed.urgencyLevel
      : params.daysUntilExpiry <= 7
        ? 'immediate'
        : params.daysUntilExpiry <= 14
          ? 'high'
          : 'moderate';

  return {
    recommendedDiscountPercent: clampedDiscount,
    suggestedClearancePrice: computedPrice,
    urgencyLevel: urgency,
    rationale: parsed.rationale,
    merchandisingActions: Array.isArray(parsed.merchandisingActions) ? parsed.merchandisingActions : [],
    expectedSellThroughDays: Math.max(
      1,
      Math.min(Math.max(1, params.daysUntilExpiry), Math.round(Number(parsed.expectedSellThroughDays) || 3))
    ),
    safetyNote:
      parsed.safetyNote ||
      'Inspect physical freshness and verify manager approval before publishing clearance pricing to POS.',
  };
}


