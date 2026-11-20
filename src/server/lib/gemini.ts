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
