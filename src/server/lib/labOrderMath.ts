export type LabOrderStatus = 'ordered' | 'sample_collected' | 'processing' | 'reported';
export type DoctorSignOffStatus = 'pending' | 'approved' | 'revision_requested';
export type AnalyteFlag = 'normal' | 'low' | 'high' | 'critical';

export interface DiagnosticParameterDef {
  key: string;
  label: string;
  unit: string;
  minNormal: number | null;
  maxNormal: number | null;
  referenceRangeText: string;
}

export interface MeasuredAnalyteInput {
  key: string;
  label: string;
  value: string;
  unit: string;
  minNormal?: number | null;
  maxNormal?: number | null;
  referenceRangeText: string;
}

export interface EvaluatedAnalyte {
  key: string;
  label: string;
  value: string;
  numericValue: number | null;
  unit: string;
  referenceRangeText: string;
  flag: AnalyteFlag;
}

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/csv',
  'text/plain',
]);

export const MAX_LAB_ATTACHMENT_BYTES = 1_500_000; // 1.5 MB

/**
 * Classifies a numeric analyte reading against reference bounds.
 * Marks readings >35% outside the reference span (or extreme >2x / <0.5x single-sided bounds) as 'critical'.
 */
export function evaluateAnalyteFlag(
  numericValue: number | null,
  minNormal: number | null,
  maxNormal: number | null
): AnalyteFlag {
  if (numericValue === null || !Number.isFinite(numericValue)) {
    return 'normal';
  }

  const hasMin = minNormal !== null && Number.isFinite(minNormal);
  const hasMax = maxNormal !== null && Number.isFinite(maxNormal);

  if (hasMin && hasMax) {
    const span = Math.max(0.0001, maxNormal! - minNormal!);
    if (numericValue < minNormal!) {
      return minNormal! - numericValue > span * 0.35 ? 'critical' : 'low';
    }
    if (numericValue > maxNormal!) {
      return numericValue - maxNormal! > span * 0.35 ? 'critical' : 'high';
    }
    return 'normal';
  }

  if (hasMax && numericValue > maxNormal!) {
    return numericValue >= maxNormal! * 1.5 ? 'critical' : 'high';
  }

  if (hasMin && numericValue < minNormal!) {
    return numericValue <= minNormal! * 0.65 ? 'critical' : 'low';
  }

  return 'normal';
}

export function evaluateLabMeasurements(inputs: MeasuredAnalyteInput[]): {
  values: EvaluatedAnalyte[];
  abnormalCount: number;
  criticalCount: number;
} {
  let abnormalCount = 0;
  let criticalCount = 0;

  const values: EvaluatedAnalyte[] = inputs.map((item) => {
    const trimmed = item.value.trim();
    const parsed = trimmed !== '' && /^-?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : null;
    const flag = evaluateAnalyteFlag(
      parsed,
      item.minNormal ?? null,
      item.maxNormal ?? null
    );

    if (flag !== 'normal') abnormalCount += 1;
    if (flag === 'critical') criticalCount += 1;

    return {
      key: item.key,
      label: item.label,
      value: trimmed,
      numericValue: parsed,
      unit: item.unit,
      referenceRangeText: item.referenceRangeText,
      flag,
    };
  });

  return { values, abnormalCount, criticalCount };
}

const VALID_LAB_TRANSITIONS: Record<LabOrderStatus, LabOrderStatus[]> = {
  ordered: ['sample_collected', 'processing', 'reported'],
  sample_collected: ['processing', 'reported'],
  processing: ['reported', 'sample_collected'],
  reported: ['processing'], // allowed if doctor requests revision
};

export function validateLabOrderTransition(
  fromStatus: LabOrderStatus,
  toStatus: LabOrderStatus
): { valid: boolean; reason?: string } {
  if (fromStatus === toStatus) return { valid: true };
  const allowed = VALID_LAB_TRANSITIONS[fromStatus] ?? [];
  if (!allowed.includes(toStatus)) {
    return {
      valid: false,
      reason: `Cannot transition lab order from '${fromStatus}' to '${toStatus}'.`,
    };
  }
  return { valid: true };
}

export function canDoctorSignOffOrder(
  orderStatus: LabOrderStatus,
  hasUploadedResult: boolean
): { allowed: boolean; reason?: string } {
  if (orderStatus !== 'reported' || !hasUploadedResult) {
    return {
      allowed: false,
      reason: 'Lab results must be uploaded and marked reported before a doctor can approve or sign off.',
    };
  }
  return { allowed: true };
}

export function validateLabAttachment(
  fileName: string | null | undefined,
  mimeType: string | null | undefined,
  sizeBytes: number | null | undefined
): { valid: boolean; reason?: string } {
  if (!fileName && !mimeType) return { valid: true };
  if (!mimeType || !ALLOWED_MIME_TYPES.has(mimeType.toLowerCase())) {
    return {
      valid: false,
      reason: 'Unsupported report file format. Allowed formats: PDF, PNG, JPG, WEBP, CSV, or TXT.',
    };
  }
  if (typeof sizeBytes === 'number' && sizeBytes > MAX_LAB_ATTACHMENT_BYTES) {
    return {
      valid: false,
      reason: 'Uploaded lab report file exceeds the 1.5 MB maximum size limit.',
    };
  }
  return { valid: true };
}
