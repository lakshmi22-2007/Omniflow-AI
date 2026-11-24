import { Router } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  branches,
  diagnosticTests,
  doctors,
  labResultUploads,
  labTestOrders,
  patients,
} from '../../db/schema.ts';
import {
  canDoctorSignOffOrder,
  evaluateLabMeasurements,
  validateLabAttachment,
  validateLabOrderTransition,
  type DiagnosticParameterDef,
  type LabOrderStatus,
} from '../lib/labOrderMath.ts';
import {
  type AuthRequest,
  recordAuditLog,
  requireAuth,
  requireTenant,
} from '../middleware/auth.ts';

export const labOrdersRouter = Router();

const parameterDefSchema = z.object({
  key: z.string().trim().min(1).max(40),
  label: z.string().trim().min(1).max(80),
  unit: z.string().trim().max(30).default(''),
  minNormal: z.coerce.number().nullable().optional(),
  maxNormal: z.coerce.number().nullable().optional(),
  referenceRangeText: z.string().trim().min(1).max(80),
});

const createDiagnosticTestSchema = z.object({
  testCode: z.string().trim().min(2).max(24),
  testName: z.string().trim().min(3).max(140),
  category: z
    .enum(['hematology', 'biochemistry', 'endocrinology', 'microbiology', 'immunology', 'radiology'])
    .default('biochemistry'),
  sampleType: z
    .enum(['whole_blood', 'serum', 'plasma', 'urine', 'swab', 'imaging'])
    .default('serum'),
  turnaroundHours: z.coerce.number().int().min(1).max(168).default(6),
  priceInr: z.coerce.number().min(0).max(100000).default(450),
  fastingRequired: z.boolean().default(false),
  parameters: z.array(parameterDefSchema).min(1).max(15),
});

const createLabOrderSchema = z.object({
  patientId: z.string().uuid(),
  doctorId: z.string().uuid(),
  diagnosticTestId: z.string().uuid(),
  priority: z.enum(['routine', 'urgent', 'stat']).default('routine'),
  clinicalNotes: z.string().trim().max(400).optional(),
});

const updateStatusSchema = z.object({
  status: z.enum(['ordered', 'sample_collected', 'processing']),
});

const uploadResultsSchema = z.object({
  values: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(40),
        label: z.string().trim().min(1).max(80),
        value: z.string().trim().min(1).max(60),
        unit: z.string().trim().max(30).default(''),
        minNormal: z.number().nullable().optional(),
        maxNormal: z.number().nullable().optional(),
        referenceRangeText: z.string().trim().max(80).default(''),
      })
    )
    .min(1),
  technicianSummary: z.string().trim().min(4).max(600),
  fileName: z.string().trim().max(180).optional().nullable(),
  fileMimeType: z.string().trim().max(100).optional().nullable(),
  fileSizeBytes: z.number().int().min(0).optional().nullable(),
  fileContentBase64: z.string().optional().nullable(),
});

const doctorSignOffSchema = z.object({
  decision: z.enum(['approve', 'request_revision']),
  doctorId: z.string().uuid(),
  signOffNotes: z.string().trim().min(4, 'Clinical review note must be at least 4 characters.').max(600),
});

const DEFAULT_DIAGNOSTIC_CATALOG: Array<{
  testCode: string;
  testName: string;
  category: string;
  sampleType: string;
  turnaroundHours: number;
  priceInr: string;
  fastingRequired: boolean;
  parametersJson: DiagnosticParameterDef[];
}> = [
  {
    testCode: 'HBA1C-01',
    testName: 'Glycated Hemoglobin (HbA1c)',
    category: 'biochemistry',
    sampleType: 'whole_blood',
    turnaroundHours: 4,
    priceInr: '550.00',
    fastingRequired: false,
    parametersJson: [
      { key: 'hba1c', label: 'HbA1c (HPLC)', unit: '%', minNormal: 4.0, maxNormal: 5.6, referenceRangeText: '4.0 - 5.6 %' },
      { key: 'eag', label: 'Estimated Avg Glucose', unit: 'mg/dL', minNormal: 70, maxNormal: 117, referenceRangeText: '70 - 117 mg/dL' },
    ],
  },
  {
    testCode: 'CBC-01',
    testName: 'Complete Blood Count (CBC)',
    category: 'hematology',
    sampleType: 'whole_blood',
    turnaroundHours: 2,
    priceInr: '350.00',
    fastingRequired: false,
    parametersJson: [
      { key: 'hb', label: 'Hemoglobin', unit: 'g/dL', minNormal: 12.0, maxNormal: 16.5, referenceRangeText: '12.0 - 16.5 g/dL' },
      { key: 'wbc', label: 'Total WBC Count', unit: 'x10³/µL', minNormal: 4.0, maxNormal: 11.0, referenceRangeText: '4.0 - 11.0 x10³/µL' },
      { key: 'platelets', label: 'Platelet Count', unit: 'x10³/µL', minNormal: 150, maxNormal: 450, referenceRangeText: '150 - 450 x10³/µL' },
    ],
  },
  {
    testCode: 'LIPID-01',
    testName: 'Fasting Lipid Profile',
    category: 'biochemistry',
    sampleType: 'serum',
    turnaroundHours: 6,
    priceInr: '680.00',
    fastingRequired: true,
    parametersJson: [
      { key: 'total_chol', label: 'Total Cholesterol', unit: 'mg/dL', minNormal: null, maxNormal: 200, referenceRangeText: '< 200 mg/dL' },
      { key: 'ldl', label: 'LDL Cholesterol', unit: 'mg/dL', minNormal: null, maxNormal: 100, referenceRangeText: '< 100 mg/dL' },
      { key: 'hdl', label: 'HDL Cholesterol', unit: 'mg/dL', minNormal: 40, maxNormal: null, referenceRangeText: '> 40 mg/dL' },
      { key: 'triglycerides', label: 'Triglycerides', unit: 'mg/dL', minNormal: null, maxNormal: 150, referenceRangeText: '< 150 mg/dL' },
    ],
  },
  {
    testCode: 'TSH-01',
    testName: 'Thyroid Profile (TSH, Free T3, Free T4)',
    category: 'endocrinology',
    sampleType: 'serum',
    turnaroundHours: 8,
    priceInr: '620.00',
    fastingRequired: false,
    parametersJson: [
      { key: 'tsh', label: 'TSH Ultra-Sensitive', unit: 'µIU/mL', minNormal: 0.4, maxNormal: 4.2, referenceRangeText: '0.4 - 4.2 µIU/mL' },
      { key: 'ft4', label: 'Free T4', unit: 'ng/dL', minNormal: 0.8, maxNormal: 1.8, referenceRangeText: '0.8 - 1.8 ng/dL' },
    ],
  },
  {
    testCode: 'LFT-01',
    testName: 'Liver Function Test (LFT)',
    category: 'biochemistry',
    sampleType: 'serum',
    turnaroundHours: 6,
    priceInr: '590.00',
    fastingRequired: false,
    parametersJson: [
      { key: 'sgpt', label: 'ALT / SGPT', unit: 'U/L', minNormal: 7, maxNormal: 45, referenceRangeText: '7 - 45 U/L' },
      { key: 'sgot', label: 'AST / SGOT', unit: 'U/L', minNormal: 8, maxNormal: 40, referenceRangeText: '8 - 40 U/L' },
      { key: 'bilirubin', label: 'Total Bilirubin', unit: 'mg/dL', minNormal: 0.2, maxNormal: 1.2, referenceRangeText: '0.2 - 1.2 mg/dL' },
    ],
  },
  {
    testCode: 'URINE-01',
    testName: 'Urine Routine & Microscopy',
    category: 'microbiology',
    sampleType: 'urine',
    turnaroundHours: 3,
    priceInr: '220.00',
    fastingRequired: false,
    parametersJson: [
      { key: 'ph', label: 'Urine pH', unit: '', minNormal: 4.5, maxNormal: 8.0, referenceRangeText: '4.5 - 8.0' },
      { key: 'specific_gravity', label: 'Specific Gravity', unit: '', minNormal: 1.005, maxNormal: 1.03, referenceRangeText: '1.005 - 1.030' },
    ],
  },
];

/**
 * Ensures diagnostic test catalog and sample synthetic lab orders exist once for a clinic tenant.
 */
async function ensureDiagnosticCatalogAndInitialOrders(tenantId: string) {
  const [existingTests, docRows, patRows, branchRows] = await Promise.all([
    db.select().from(diagnosticTests).where(eq(diagnosticTests.tenantId, tenantId)),
    db.select().from(doctors).where(eq(doctors.tenantId, tenantId)),
    db.select().from(patients).where(eq(patients.tenantId, tenantId)),
    db.select().from(branches).where(eq(branches.tenantId, tenantId)),
  ]);

  let catalog = existingTests;
  if (catalog.length === 0) {
    catalog = await db
      .insert(diagnosticTests)
      .values(
        DEFAULT_DIAGNOSTIC_CATALOG.map((t) => ({
          tenantId,
          ...t,
        }))
      )
      .returning();
  }

  // Only enrich initial sample lab orders if doctors & patients exist and tenant has <= 1 order
  if (docRows.length === 0 || patRows.length === 0 || branchRows.length === 0) return;

  const existingOrders = await db
    .select()
    .from(labTestOrders)
    .where(eq(labTestOrders.tenantId, tenantId));

  if (existingOrders.length > 1) return;

  const testByCode = new Map(catalog.map((t) => [t.testCode, t]));
  const hba1cTest = testByCode.get('HBA1C-01') ?? catalog[0];
  const lipidTest = testByCode.get('LIPID-01') ?? catalog[0];
  const cbcTest = testByCode.get('CBC-01') ?? catalog[0];
  const tshTest = testByCode.get('TSH-01') ?? catalog[0];

  const branchId = docRows[0].branchId || branchRows[0].id;
  const dr1 = docRows[0];
  const dr2 = docRows[1] ?? docRows[0];
  const pat1 = patRows[0];
  const pat2 = patRows[1] ?? patRows[0];

  // Upgrade existing single seeded HBA1C order with orderNo & diagnosticTestId if present
  if (existingOrders.length === 1 && !existingOrders[0].orderNo) {
    await db
      .update(labTestOrders)
      .set({
        orderNo: 'LAB-1001',
        diagnosticTestId: hba1cTest.id,
        sampleType: hba1cTest.sampleType,
        priority: 'routine',
        clinicalNotes: 'Quarterly glycemic follow-up (Synthetic)',
        sampleCollectedAt: new Date(Date.now() - 95 * 60_000),
      })
      .where(eq(labTestOrders.id, existingOrders[0].id));
  }

  // Insert 3 rich synthetic orders across states: Reported awaiting Doctor Sign-Off, Signed-Off Approved, and Sample Collected
  await db.transaction(async (tx) => {
    // 1. Reported Lipid Profile awaiting Doctor Sign-Off (with elevated LDL flag + downloadable synthetic TXT lab report)
    const [reportedOrder] = await tx
      .insert(labTestOrders)
      .values({
        tenantId,
        branchId,
        patientId: pat1.id,
        doctorId: dr1.id,
        diagnosticTestId: lipidTest.id,
        orderNo: 'LAB-1002',
        testCode: lipidTest.testCode,
        testName: lipidTest.testName,
        priority: 'urgent',
        sampleType: lipidTest.sampleType,
        clinicalNotes: '12-hour fasting lipid assessment for cardiovascular risk follow-up (Synthetic)',
        sampleCollectedAt: new Date(Date.now() - 4 * 3600_000),
        status: 'reported',
        resultSummary: 'Total Cholesterol 228 mg/dL (High), LDL 146 mg/dL (High), HDL 44 mg/dL (Normal), Triglycerides 190 mg/dL (High). Ready for physician review.',
        doctorSignOffStatus: 'pending',
      })
      .returning();

    const lipidEval = evaluateLabMeasurements([
      { key: 'total_chol', label: 'Total Cholesterol', value: '228', unit: 'mg/dL', minNormal: null, maxNormal: 200, referenceRangeText: '< 200 mg/dL' },
      { key: 'ldl', label: 'LDL Cholesterol', value: '146', unit: 'mg/dL', minNormal: null, maxNormal: 100, referenceRangeText: '< 100 mg/dL' },
      { key: 'hdl', label: 'HDL Cholesterol', value: '44', unit: 'mg/dL', minNormal: 40, maxNormal: null, referenceRangeText: '> 40 mg/dL' },
      { key: 'triglycerides', label: 'Triglycerides', value: '190', unit: 'mg/dL', minNormal: null, maxNormal: 150, referenceRangeText: '< 150 mg/dL' },
    ]);

    const syntheticReportText = [
      'OMNIFLOW DIAGNOSTICS — LABORATORY RESULT REPORT (SYNTHETIC)',
      `Order No: LAB-1002 | Panel: ${lipidTest.testName} (${lipidTest.testCode})`,
      `Patient: ${pat1.fullName} (${pat1.uhid})`,
      `Ordering Physician: ${dr1.fullName}`,
      '------------------------------------------------------------',
      ...lipidEval.values.map(
        (v) => `${v.label}: ${v.value} ${v.unit}  [Ref: ${v.referenceRangeText}]  (${v.flag.toUpperCase()})`
      ),
      '------------------------------------------------------------',
      'Status: Pending Licensed Physician Review & Sign-Off',
    ].join('\n');

    await tx.insert(labResultUploads).values({
      tenantId,
      labOrderId: reportedOrder.id,
      versionNo: 1,
      valuesJson: lipidEval.values,
      abnormalCount: lipidEval.abnormalCount,
      criticalCount: lipidEval.criticalCount,
      technicianSummary:
        'Fasting serum sample analyzed on automated chemistry analyzer; QC passed. Elevated LDL & triglycerides flagged for physician review.',
      fileName: 'LAB-1002_Lipid_Profile_Report.txt',
      fileMimeType: 'text/plain',
      fileSizeBytes: Buffer.byteLength(syntheticReportText, 'utf8'),
      fileContentBase64: Buffer.from(syntheticReportText, 'utf8').toString('base64'),
      uploadedByName: 'Priya Lab Technician',
    });

    // 2. Completed & Doctor Signed-Off CBC Report
    const [signedOrder] = await tx
      .insert(labTestOrders)
      .values({
        tenantId,
        branchId,
        patientId: pat2.id,
        doctorId: dr2.id,
        diagnosticTestId: cbcTest.id,
        orderNo: 'LAB-1003',
        testCode: cbcTest.testCode,
        testName: cbcTest.testName,
        priority: 'routine',
        sampleType: cbcTest.sampleType,
        clinicalNotes: 'Routine seasonal fever workup (Synthetic)',
        sampleCollectedAt: new Date(Date.now() - 8 * 3600_000),
        status: 'reported',
        resultSummary: 'All CBC parameters within reference range. Hemoglobin 13.4 g/dL, WBC 7.2 x10³/µL, Platelets 265 x10³/µL.',
        doctorSignOffStatus: 'approved',
        doctorSignOffNotes: 'Reviewed and approved. Normal hematology panel; cleared for patient release.',
        signedOffByDoctorId: dr2.id,
        signedOffAt: new Date(Date.now() - 2 * 3600_000),
        verifiedAt: new Date(Date.now() - 2 * 3600_000),
      })
      .returning();

    const cbcEval = evaluateLabMeasurements([
      { key: 'hb', label: 'Hemoglobin', value: '13.4', unit: 'g/dL', minNormal: 12.0, maxNormal: 16.5, referenceRangeText: '12.0 - 16.5 g/dL' },
      { key: 'wbc', label: 'Total WBC Count', value: '7.2', unit: 'x10³/µL', minNormal: 4.0, maxNormal: 11.0, referenceRangeText: '4.0 - 11.0 x10³/µL' },
      { key: 'platelets', label: 'Platelet Count', value: '265', unit: 'x10³/µL', minNormal: 150, maxNormal: 450, referenceRangeText: '150 - 450 x10³/µL' },
    ]);

    await tx.insert(labResultUploads).values({
      tenantId,
      labOrderId: signedOrder.id,
      versionNo: 1,
      valuesJson: cbcEval.values,
      abnormalCount: 0,
      criticalCount: 0,
      technicianSummary: 'EDTA whole blood smear & automated count normal.',
      uploadedByName: 'Priya Lab Technician',
    });

    // 3. Ordered Thyroid panel waiting for sample collection
    await tx.insert(labTestOrders).values({
      tenantId,
      branchId,
      patientId: pat2.id,
      doctorId: dr1.id,
      diagnosticTestId: tshTest.id,
      orderNo: 'LAB-1004',
      testCode: tshTest.testCode,
      testName: tshTest.testName,
      priority: 'routine',
      sampleType: tshTest.sampleType,
      clinicalNotes: 'Annual thyroid screening (Synthetic)',
      status: 'ordered',
      doctorSignOffStatus: 'pending',
    });
  });
}

// GET /api/clinic/lab-orders — Complete lab management state (catalog, orders, latest uploads, doctors, patients, KPIs)
labOrdersRouter.get('/', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'all';
  const signOffFilter = typeof req.query.signOff === 'string' ? req.query.signOff.trim().toLowerCase() : 'all';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  try {
    await ensureDiagnosticCatalogAndInitialOrders(tenantId);

    const [catalogRows, doctorRows, patientRows, orderRows, uploadRows] = await Promise.all([
      db
        .select()
        .from(diagnosticTests)
        .where(eq(diagnosticTests.tenantId, tenantId))
        .orderBy(asc(diagnosticTests.category), asc(diagnosticTests.testName)),
      db
        .select()
        .from(doctors)
        .where(eq(doctors.tenantId, tenantId))
        .orderBy(asc(doctors.fullName)),
      db
        .select({
          id: patients.id,
          uhid: patients.uhid,
          fullName: patients.fullName,
          phone: patients.phone,
          gender: patients.gender,
          isSynthetic: patients.isSynthetic,
        })
        .from(patients)
        .where(eq(patients.tenantId, tenantId))
        .orderBy(asc(patients.fullName)),
      db
        .select({
          id: labTestOrders.id,
          orderNo: labTestOrders.orderNo,
          branchId: labTestOrders.branchId,
          patientId: labTestOrders.patientId,
          doctorId: labTestOrders.doctorId,
          diagnosticTestId: labTestOrders.diagnosticTestId,
          testCode: labTestOrders.testCode,
          testName: labTestOrders.testName,
          priority: labTestOrders.priority,
          sampleType: labTestOrders.sampleType,
          clinicalNotes: labTestOrders.clinicalNotes,
          sampleCollectedAt: labTestOrders.sampleCollectedAt,
          status: labTestOrders.status,
          resultSummary: labTestOrders.resultSummary,
          doctorSignOffStatus: labTestOrders.doctorSignOffStatus,
          doctorSignOffNotes: labTestOrders.doctorSignOffNotes,
          signedOffByDoctorId: labTestOrders.signedOffByDoctorId,
          signedOffAt: labTestOrders.signedOffAt,
          createdAt: labTestOrders.createdAt,
          patientName: patients.fullName,
          patientUhid: patients.uhid,
          patientPhone: patients.phone,
          patientGender: patients.gender,
          doctorName: doctors.fullName,
          doctorSpecialization: doctors.specialization,
          branchName: branches.name,
        })
        .from(labTestOrders)
        .innerJoin(patients, eq(labTestOrders.patientId, patients.id))
        .innerJoin(doctors, eq(labTestOrders.doctorId, doctors.id))
        .innerJoin(branches, eq(labTestOrders.branchId, branches.id))
        .where(eq(labTestOrders.tenantId, tenantId))
        .orderBy(desc(labTestOrders.createdAt)),
      db
        .select({
          id: labResultUploads.id,
          labOrderId: labResultUploads.labOrderId,
          versionNo: labResultUploads.versionNo,
          valuesJson: labResultUploads.valuesJson,
          abnormalCount: labResultUploads.abnormalCount,
          criticalCount: labResultUploads.criticalCount,
          technicianSummary: labResultUploads.technicianSummary,
          fileName: labResultUploads.fileName,
          fileMimeType: labResultUploads.fileMimeType,
          fileSizeBytes: labResultUploads.fileSizeBytes,
          uploadedByName: labResultUploads.uploadedByName,
          uploadedAt: labResultUploads.uploadedAt,
        })
        .from(labResultUploads)
        .where(eq(labResultUploads.tenantId, tenantId))
        .orderBy(desc(labResultUploads.versionNo)),
    ]);

    const doctorById = new Map(doctorRows.map((d) => [d.id, d]));
    const testById = new Map(catalogRows.map((t) => [t.id, t]));
    const testByCode = new Map(catalogRows.map((t) => [t.testCode, t]));

    const latestUploadByOrder = new Map<string, (typeof uploadRows)[number]>();
    const uploadCountByOrder = new Map<string, number>();
    for (const u of uploadRows) {
      uploadCountByOrder.set(u.labOrderId, (uploadCountByOrder.get(u.labOrderId) ?? 0) + 1);
      if (!latestUploadByOrder.has(u.labOrderId)) {
        latestUploadByOrder.set(u.labOrderId, u);
      }
    }

    const enrichedOrders = orderRows.map((o) => {
      const latestUpload = latestUploadByOrder.get(o.id) ?? null;
      const matchedTest =
        (o.diagnosticTestId ? testById.get(o.diagnosticTestId) : null) ??
        testByCode.get(o.testCode) ??
        null;
      const signedDoctor = o.signedOffByDoctorId
        ? doctorById.get(o.signedOffByDoctorId)?.fullName ?? null
        : null;

      return {
        ...o,
        orderNo: o.orderNo || `LAB-${o.id.slice(0, 6).toUpperCase()}`,
        signedOffByDoctorName: signedDoctor,
        testParameters: matchedTest?.parametersJson ?? [],
        turnaroundHours: matchedTest?.turnaroundHours ?? 6,
        priceInr: Number(matchedTest?.priceInr ?? 450),
        uploadVersionCount: uploadCountByOrder.get(o.id) ?? 0,
        latestUpload: latestUpload
          ? {
              id: latestUpload.id,
              versionNo: latestUpload.versionNo,
              values: latestUpload.valuesJson ?? [],
              abnormalCount: latestUpload.abnormalCount,
              criticalCount: latestUpload.criticalCount,
              technicianSummary: latestUpload.technicianSummary,
              fileName: latestUpload.fileName,
              fileMimeType: latestUpload.fileMimeType,
              fileSizeBytes: latestUpload.fileSizeBytes,
              hasAttachment: Boolean(latestUpload.fileName),
              uploadedByName: latestUpload.uploadedByName,
              uploadedAt: latestUpload.uploadedAt,
            }
          : null,
      };
    });

    const kpis = {
      totalOrders: enrichedOrders.length,
      inProgressCount: enrichedOrders.filter((o) => o.status !== 'reported').length,
      pendingSignOffCount: enrichedOrders.filter(
        (o) => o.status === 'reported' && o.doctorSignOffStatus !== 'approved'
      ).length,
      approvedCount: enrichedOrders.filter((o) => o.doctorSignOffStatus === 'approved').length,
      abnormalOrdersCount: enrichedOrders.filter(
        (o) => (o.latestUpload?.abnormalCount ?? 0) > 0
      ).length,
      criticalOrdersCount: enrichedOrders.filter(
        (o) => (o.latestUpload?.criticalCount ?? 0) > 0
      ).length,
      catalogCount: catalogRows.length,
    };

    const filteredOrders = enrichedOrders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (signOffFilter !== 'all' && o.doctorSignOffStatus !== signOffFilter) return false;
      if (search) {
        const hay = `${o.orderNo} ${o.testCode} ${o.testName} ${o.patientName} ${o.patientUhid} ${o.doctorName}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    return res.json({
      tenantIndustry: req.tenantContext!.industry,
      kpis,
      diagnosticTests: catalogRows.map((t) => ({
        ...t,
        priceInr: Number(t.priceInr ?? 0),
        parameters: t.parametersJson ?? [],
      })),
      doctors: doctorRows.map((d) => ({
        id: d.id,
        fullName: d.fullName,
        specialization: d.specialization,
        registrationNo: d.registrationNo,
      })),
      patients: patientRows,
      orders: filteredOrders,
    });
  } catch (err) {
    console.error('GET /api/clinic/lab-orders error:', err);
    return res.status(500).json({ error: 'Unable to load lab orders.' });
  }
});

// POST /api/clinic/lab-orders/tests — Add new diagnostic test panel to tenant catalog
labOrdersRouter.post('/tests', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const parsed = createDiagnosticTestSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid diagnostic test definition.',
    });
  }

  const d = parsed.data;
  const normalizedCode = d.testCode.toUpperCase();

  try {
    const [created] = await db
      .insert(diagnosticTests)
      .values({
        tenantId,
        testCode: normalizedCode,
        testName: d.testName,
        category: d.category,
        sampleType: d.sampleType,
        turnaroundHours: d.turnaroundHours,
        priceInr: d.priceInr.toFixed(2),
        fastingRequired: d.fastingRequired,
        parametersJson: d.parameters.map((p) => ({
          key: p.key.toLowerCase().replace(/[^a-z0-9_]+/g, '_'),
          label: p.label,
          unit: p.unit,
          minNormal: p.minNormal ?? null,
          maxNormal: p.maxNormal ?? null,
          referenceRangeText: p.referenceRangeText,
        })),
      })
      .returning();

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser?.id ?? null,
      actorEmail: req.dbUser?.email ?? 'lab@omniflow.local',
      action: 'clinic.diagnostic_test_created',
      resourceType: 'diagnostic_test',
      resourceId: created.id,
      metadata: { testCode: created.testCode, testName: created.testName, category: created.category },
    });

    return res.status(201).json({ test: created });
  } catch (err: unknown) {
    const pgCode = (err as { code?: string })?.code;
    if (pgCode === '23505') {
      return res.status(409).json({ error: `Test code '${normalizedCode}' already exists in this clinic.` });
    }
    console.error('POST /api/clinic/lab-orders/tests error:', err);
    return res.status(500).json({ error: 'Unable to create diagnostic test.' });
  }
});

// POST /api/clinic/lab-orders — Create new lab order for a patient
labOrdersRouter.post('/', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const parsed = createLabOrderSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid lab order payload.',
    });
  }

  const d = parsed.data;

  try {
    const [patRows, docRows, testRows] = await Promise.all([
      db
        .select({ id: patients.id, fullName: patients.fullName })
        .from(patients)
        .where(and(eq(patients.id, d.patientId), eq(patients.tenantId, tenantId)))
        .limit(1),
      db
        .select({ id: doctors.id, branchId: doctors.branchId, fullName: doctors.fullName })
        .from(doctors)
        .where(and(eq(doctors.id, d.doctorId), eq(doctors.tenantId, tenantId)))
        .limit(1),
      db
        .select()
        .from(diagnosticTests)
        .where(and(eq(diagnosticTests.id, d.diagnosticTestId), eq(diagnosticTests.tenantId, tenantId)))
        .limit(1),
    ]);

    if (!patRows[0]) return res.status(404).json({ error: 'Selected patient not found.' });
    if (!docRows[0]) return res.status(404).json({ error: 'Selected doctor not found.' });
    if (!testRows[0]) return res.status(404).json({ error: 'Selected diagnostic test not found.' });

    const existingCount = await db
      .select({ id: labTestOrders.id })
      .from(labTestOrders)
      .where(eq(labTestOrders.tenantId, tenantId));

    const orderNo = `LAB-${1001 + existingCount.length}`;

    const [created] = await db
      .insert(labTestOrders)
      .values({
        tenantId,
        branchId: docRows[0].branchId,
        patientId: patRows[0].id,
        doctorId: docRows[0].id,
        diagnosticTestId: testRows[0].id,
        orderNo,
        testCode: testRows[0].testCode,
        testName: testRows[0].testName,
        priority: d.priority,
        sampleType: testRows[0].sampleType,
        clinicalNotes: d.clinicalNotes || null,
        status: 'ordered',
        doctorSignOffStatus: 'pending',
      })
      .returning();

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser?.id ?? null,
      actorEmail: req.dbUser?.email ?? 'clinic@omniflow.local',
      action: 'clinic.lab_order_created',
      resourceType: 'lab_test_order',
      resourceId: created.id,
      metadata: {
        orderNo,
        testCode: created.testCode,
        patientName: patRows[0].fullName,
        doctorName: docRows[0].fullName,
        priority: created.priority,
      },
    });

    return res.status(201).json({ order: created });
  } catch (err) {
    console.error('POST /api/clinic/lab-orders error:', err);
    return res.status(500).json({ error: 'Unable to create lab order.' });
  }
});

// PATCH /api/clinic/lab-orders/:id/status — Advance specimen collection / processing status
labOrdersRouter.patch(
  '/:id/status',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const orderId = String(req.params.id);
    const parsed = updateStatusSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid lab order status update.' });
    }

    try {
      const [existing] = await db
        .select()
        .from(labTestOrders)
        .where(and(eq(labTestOrders.id, orderId), eq(labTestOrders.tenantId, tenantId)))
        .limit(1);

      if (!existing) {
        return res.status(404).json({ error: 'Lab order not found.' });
      }

      const check = validateLabOrderTransition(
        existing.status as LabOrderStatus,
        parsed.data.status
      );
      if (!check.valid) {
        return res.status(400).json({ error: check.reason });
      }

      const [updated] = await db
        .update(labTestOrders)
        .set({
          status: parsed.data.status,
          sampleCollectedAt:
            parsed.data.status === 'sample_collected' && !existing.sampleCollectedAt
              ? new Date()
              : existing.sampleCollectedAt,
        })
        .where(and(eq(labTestOrders.id, orderId), eq(labTestOrders.tenantId, tenantId)))
        .returning();

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'lab@omniflow.local',
        action: 'clinic.lab_order_status_updated',
        resourceType: 'lab_test_order',
        resourceId: orderId,
        metadata: {
          orderNo: existing.orderNo,
          fromStatus: existing.status,
          toStatus: updated.status,
        },
      });

      return res.json({ order: updated });
    } catch (err) {
      console.error('PATCH /api/clinic/lab-orders/:id/status error:', err);
      return res.status(500).json({ error: 'Unable to update lab order status.' });
    }
  }
);

// POST /api/clinic/lab-orders/:id/results — Upload structured lab values + optional PDF/image/CSV report file
labOrdersRouter.post(
  '/:id/results',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const orderId = String(req.params.id);
    const parsed = uploadResultsSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid lab results payload.',
      });
    }

    const d = parsed.data;
    const attachmentCheck = validateLabAttachment(d.fileName, d.fileMimeType, d.fileSizeBytes);
    if (!attachmentCheck.valid) {
      return res.status(400).json({ error: attachmentCheck.reason });
    }

    try {
      const [existingOrder] = await db
        .select()
        .from(labTestOrders)
        .where(and(eq(labTestOrders.id, orderId), eq(labTestOrders.tenantId, tenantId)))
        .limit(1);

      if (!existingOrder) {
        return res.status(404).json({ error: 'Lab order not found.' });
      }

      const evaluated = evaluateLabMeasurements(d.values);

      const priorUploads = await db
        .select({ versionNo: labResultUploads.versionNo })
        .from(labResultUploads)
        .where(eq(labResultUploads.labOrderId, orderId));

      const nextVersion =
        priorUploads.length > 0 ? Math.max(...priorUploads.map((u) => u.versionNo)) + 1 : 1;

      const outcome = await db.transaction(async (tx) => {
        const [upload] = await tx
          .insert(labResultUploads)
          .values({
            tenantId,
            labOrderId: orderId,
            versionNo: nextVersion,
            valuesJson: evaluated.values,
            abnormalCount: evaluated.abnormalCount,
            criticalCount: evaluated.criticalCount,
            technicianSummary: d.technicianSummary,
            fileName: d.fileName || null,
            fileMimeType: d.fileMimeType || null,
            fileSizeBytes: d.fileSizeBytes ?? null,
            fileContentBase64: d.fileContentBase64 || null,
            uploadedByUserId: req.dbUser?.id ?? null,
            uploadedByName: req.dbUser?.fullName ?? req.dbUser?.email ?? 'Lab Technician',
          })
          .returning();

        const [updatedOrder] = await tx
          .update(labTestOrders)
          .set({
            status: 'reported',
            resultSummary: d.technicianSummary,
            sampleCollectedAt: existingOrder.sampleCollectedAt ?? new Date(),
            doctorSignOffStatus: 'pending',
            signedOffAt: null,
            signedOffByDoctorId: null,
          })
          .where(and(eq(labTestOrders.id, orderId), eq(labTestOrders.tenantId, tenantId)))
          .returning();

        return { upload, order: updatedOrder };
      });

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'lab@omniflow.local',
        action: 'clinic.lab_results_uploaded',
        resourceType: 'lab_test_order',
        resourceId: orderId,
        metadata: {
          orderNo: existingOrder.orderNo,
          versionNo: nextVersion,
          abnormalCount: evaluated.abnormalCount,
          criticalCount: evaluated.criticalCount,
          hasAttachment: Boolean(d.fileName),
        },
      });

      return res.status(201).json({
        order: outcome.order,
        upload: {
          id: outcome.upload.id,
          versionNo: outcome.upload.versionNo,
          abnormalCount: outcome.upload.abnormalCount,
          criticalCount: outcome.upload.criticalCount,
        },
      });
    } catch (err) {
      console.error('POST /api/clinic/lab-orders/:id/results error:', err);
      return res.status(500).json({ error: 'Unable to upload lab results.' });
    }
  }
);

// GET /api/clinic/lab-orders/uploads/:uploadId/file — Download/preview attached lab report binary file
labOrdersRouter.get(
  '/uploads/:uploadId/file',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const uploadId = String(req.params.uploadId);

    try {
      const [upload] = await db
        .select({
          fileName: labResultUploads.fileName,
          fileMimeType: labResultUploads.fileMimeType,
          fileContentBase64: labResultUploads.fileContentBase64,
        })
        .from(labResultUploads)
        .where(and(eq(labResultUploads.id, uploadId), eq(labResultUploads.tenantId, tenantId)))
        .limit(1);

      if (!upload || !upload.fileContentBase64 || !upload.fileName) {
        return res.status(404).json({ error: 'Attached lab report file not found.' });
      }

      const buf = Buffer.from(upload.fileContentBase64, 'base64');
      res.setHeader('Content-Type', upload.fileMimeType || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${upload.fileName.replace(/[^a-zA-Z0-9._-]+/g, '_')}"`
      );
      return res.send(buf);
    } catch (err) {
      console.error('GET /api/clinic/lab-orders/uploads/:uploadId/file error:', err);
      return res.status(500).json({ error: 'Unable to download lab report attachment.' });
    }
  }
);

// POST /api/clinic/lab-orders/:id/sign-off — Physician explicit approval & sign-off (or revision request)
labOrdersRouter.post(
  '/:id/sign-off',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const orderId = String(req.params.id);
    const parsed = doctorSignOffSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid doctor sign-off payload.',
      });
    }

    const d = parsed.data;

    try {
      const [existingOrder, docRows, uploads] = await Promise.all([
        db
          .select()
          .from(labTestOrders)
          .where(and(eq(labTestOrders.id, orderId), eq(labTestOrders.tenantId, tenantId)))
          .limit(1),
        db
          .select({ id: doctors.id, fullName: doctors.fullName, registrationNo: doctors.registrationNo })
          .from(doctors)
          .where(and(eq(doctors.id, d.doctorId), eq(doctors.tenantId, tenantId)))
          .limit(1),
        db
          .select({ id: labResultUploads.id })
          .from(labResultUploads)
          .where(and(eq(labResultUploads.labOrderId, orderId), eq(labResultUploads.tenantId, tenantId)))
          .limit(1),
      ]);

      const order = existingOrder[0];
      const doctor = docRows[0];

      if (!order) return res.status(404).json({ error: 'Lab order not found.' });
      if (!doctor) return res.status(404).json({ error: 'Signing doctor not found.' });

      const guard = canDoctorSignOffOrder(order.status as LabOrderStatus, uploads.length > 0);
      if (!guard.allowed) {
        return res.status(400).json({ error: guard.reason });
      }

      const now = new Date();
      const isApprove = d.decision === 'approve';

      const [updated] = await db
        .update(labTestOrders)
        .set({
          status: isApprove ? 'reported' : 'processing',
          doctorSignOffStatus: isApprove ? 'approved' : 'revision_requested',
          doctorSignOffNotes: d.signOffNotes,
          signedOffByDoctorId: doctor.id,
          signedOffAt: isApprove ? now : null,
          verifiedByUserId: isApprove ? (req.dbUser?.id ?? null) : null,
          verifiedAt: isApprove ? now : null,
        })
        .where(and(eq(labTestOrders.id, orderId), eq(labTestOrders.tenantId, tenantId)))
        .returning();

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'doctor@omniflow.local',
        action: isApprove
          ? 'clinic.lab_report_signed_off'
          : 'clinic.lab_report_revision_requested',
        resourceType: 'lab_test_order',
        resourceId: orderId,
        metadata: {
          orderNo: order.orderNo,
          decision: d.decision,
          doctorName: doctor.fullName,
          doctorRegistrationNo: doctor.registrationNo,
          signOffNotes: d.signOffNotes,
        },
      });

      return res.json({ order: updated });
    } catch (err) {
      console.error('POST /api/clinic/lab-orders/:id/sign-off error:', err);
      return res.status(500).json({ error: 'Unable to record doctor sign-off.' });
    }
  }
);
