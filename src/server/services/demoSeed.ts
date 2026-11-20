import crypto from 'crypto';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  aiRecommendations,
  appointments,
  auditLogs,
  branches,
  doctors,
  expenses,
  groceryCustomers,
  inventoryBatches,
  labTestOrders,
  organizations,
  patients,
  productCategories,
  products,
  salesOrders,
  staffInvitations,
  subscriptions,
  suppliers,
  tenantMemberships,
} from '../../db/schema.ts';
import type { DbUser } from '../middleware/auth.ts';

function addDays(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d;
}

function isoDateOffset(days: number): string {
  return addDays(days).toISOString().slice(0, 10);
}

export async function provisionDemoWorkspace(user: DbUser) {
  try {
    const suffix = user.id.slice(0, 6).toLowerCase();
    const existing = await db
      .select({ id: tenantMemberships.tenantId })
      .from(tenantMemberships)
      .where(eq(tenantMemberships.userId, user.id));

    if (existing.length >= 2) {
      return { alreadyProvisioned: true, createdCount: 0 };
    }

    // 1. Create Grocery Tenant: Kaveri Fresh Mart
    const [groceryOrg] = await db
      .insert(organizations)
      .values({
        name: 'Kaveri Fresh Mart',
        slug: `kaveri-fresh-${suffix}-${crypto.randomBytes(2).toString('hex')}`,
        industry: 'grocery',
        gstin: '33AAACK4821D1Z5',
        phone: '+91 44 2815 4490',
        email: user.email,
        address: '42 Cathedral Road, Gopalapuram, Chennai, Tamil Nadu 600086',
        locale: 'en',
        planTier: 'growth',
        status: 'active',
        settingsJson: { gstEnabled: true, loyaltyPointsPer100Inr: 2, defaultCurrency: 'INR' },
      })
      .returning();

    const [chnBranch, cbeBranch] = await db
      .insert(branches)
      .values([
        {
          tenantId: groceryOrg.id,
          name: 'Chennai — Gopalapuram Flagship',
          code: 'CHN-01',
          city: 'Chennai',
          state: 'Tamil Nadu',
          phone: '+91 44 2815 4490',
          address: '42 Cathedral Road, Chennai 600086',
          isPrimary: true,
        },
        {
          tenantId: groceryOrg.id,
          name: 'Coimbatore — RS Puram Express',
          code: 'CBE-02',
          city: 'Coimbatore',
          state: 'Tamil Nadu',
          phone: '+91 422 254 1180',
          address: '118 Diwan Bahadur Road, RS Puram, Coimbatore 641002',
          isPrimary: false,
        },
      ])
      .returning();

    await db.insert(subscriptions).values({
      tenantId: groceryOrg.id,
      planTier: 'growth',
      billingCycle: 'monthly',
      status: 'active',
      monthlyPriceInr: 4999,
      maxBranches: 5,
      maxUsers: 35,
      aiMonthlyQuota: 2500,
      currentPeriodEnd: addDays(30),
    });

    await db.insert(tenantMemberships).values({
      tenantId: groceryOrg.id,
      branchId: chnBranch.id,
      userId: user.id,
      role: 'business_owner',
      permissionsJson: ['tenant:manage', 'branch:manage', 'team:manage', 'billing:manage', 'ai:approve'],
      status: 'active',
    });

    // Seed Grocery Categories, Products, Batches, Suppliers, Customers, Orders, Expenses
    const [catStaples, catDairy] = await db
      .insert(productCategories)
      .values([
        { tenantId: groceryOrg.id, name: 'Staples & Grains', slug: 'staples-grains', defaultGstRate: '5.00' },
        { tenantId: groceryOrg.id, name: 'Fresh Dairy & Bakery', slug: 'dairy-bakery', defaultGstRate: '5.00' },
      ])
      .returning();

    const [prodRice, prodMilk, prodOil] = await db
      .insert(products)
      .values([
        {
          tenantId: groceryOrg.id,
          categoryId: catStaples.id,
          sku: 'KFM-RICE-05K',
          barcode: '8901234500112',
          name: 'Ponni Boiled Rice 5kg',
          hsnCode: '100630',
          baseUnit: 'pack',
          gstRate: '5.00',
          costPrice: '310.00',
          sellingPrice: '385.00',
          mrp: '410.00',
          reorderLevel: 25,
        },
        {
          tenantId: groceryOrg.id,
          categoryId: catDairy.id,
          sku: 'KFM-MILK-1L',
          barcode: '8901234500228',
          name: 'Farm Fresh Toned Milk 1L',
          hsnCode: '040120',
          baseUnit: 'ltr',
          gstRate: '0.00',
          costPrice: '48.00',
          sellingPrice: '58.00',
          mrp: '60.00',
          reorderLevel: 40,
        },
        {
          tenantId: groceryOrg.id,
          categoryId: catStaples.id,
          sku: 'KFM-OIL-1L',
          barcode: '8901234500334',
          name: 'Cold-Pressed Gingelly Oil 1L',
          hsnCode: '151550',
          baseUnit: 'ltr',
          gstRate: '5.00',
          costPrice: '325.00',
          sellingPrice: '420.00',
          mrp: '450.00',
          reorderLevel: 20,
        },
      ])
      .returning();

    await db.insert(inventoryBatches).values([
      {
        tenantId: groceryOrg.id,
        branchId: chnBranch.id,
        productId: prodRice.id,
        batchNo: 'BCH-26-11A',
        expiryDate: isoDateOffset(140),
        qtyOnHand: 68,
        costPrice: '310.00',
        mrp: '410.00',
      },
      {
        tenantId: groceryOrg.id,
        branchId: chnBranch.id,
        productId: prodMilk.id,
        batchNo: 'MLK-26-119',
        expiryDate: isoDateOffset(3),
        qtyOnHand: 22,
        costPrice: '48.00',
        mrp: '60.00',
      },
      {
        tenantId: groceryOrg.id,
        branchId: cbeBranch.id,
        productId: prodOil.id,
        batchNo: 'OIL-26-102',
        expiryDate: isoDateOffset(180),
        qtyOnHand: 34,
        costPrice: '325.00',
        mrp: '450.00',
      },
    ]);

    await db.insert(suppliers).values({
      tenantId: groceryOrg.id,
      name: 'Cauvery Agro Distributors Pvt Ltd',
      gstin: '33AABCC9042K1Z1',
      contactName: 'S. Karthikeyan',
      phone: '+91 98400 71234',
      email: 'dispatch@cauveryagro.example',
      paymentTermsDays: 15,
    });

    const [cust1] = await db
      .insert(groceryCustomers)
      .values([
        {
          tenantId: groceryOrg.id,
          fullName: 'Meenakshi Sundaram',
          phone: '+91 98401 22019',
          email: 'meenakshi.s@example.com',
          loyaltyPoints: 480,
          segment: 'vip',
        },
        {
          tenantId: groceryOrg.id,
          fullName: 'Aravind Natarajan',
          phone: '+91 98402 44810',
          email: 'aravind.n@example.com',
          loyaltyPoints: 145,
          segment: 'regular',
        },
      ])
      .returning();

    await db.insert(salesOrders).values([
      {
        tenantId: groceryOrg.id,
        branchId: chnBranch.id,
        customerId: cust1.id,
        orderNo: `POS-${suffix}-1001`,
        channel: 'pos',
        status: 'completed',
        subtotal: '18420.00',
        taxTotal: '921.00',
        discountTotal: '450.00',
        grandTotal: '18891.00',
        cogsTotal: '13950.00',
        paymentMethod: 'upi',
        createdByUserId: user.id,
        createdAt: addDays(-4),
      },
      {
        tenantId: groceryOrg.id,
        branchId: chnBranch.id,
        customerId: cust1.id,
        orderNo: `POS-${suffix}-1002`,
        channel: 'online',
        status: 'completed',
        subtotal: '24150.00',
        taxTotal: '1207.50',
        discountTotal: '600.00',
        grandTotal: '24757.50',
        cogsTotal: '18110.00',
        paymentMethod: 'card',
        createdByUserId: user.id,
        createdAt: addDays(-2),
      },
      {
        tenantId: groceryOrg.id,
        branchId: cbeBranch.id,
        customerId: cust1.id,
        orderNo: `POS-${suffix}-1003`,
        channel: 'scan_and_go',
        status: 'completed',
        subtotal: '31800.00',
        taxTotal: '1590.00',
        discountTotal: '800.00',
        grandTotal: '32590.00',
        cogsTotal: '23900.00',
        paymentMethod: 'upi',
        createdByUserId: user.id,
        createdAt: addDays(0),
      },
    ]);

    await db.insert(expenses).values([
      {
        tenantId: groceryOrg.id,
        branchId: chnBranch.id,
        category: 'utilities',
        description: 'Cold-chain refrigeration power bill',
        amount: '4850.00',
        expenseDate: isoDateOffset(-2),
        createdByUserId: user.id,
      },
      {
        tenantId: groceryOrg.id,
        branchId: cbeBranch.id,
        category: 'logistics',
        description: 'Same-day hyperlocal delivery fleet settlement',
        amount: '3200.00',
        expenseDate: isoDateOffset(-1),
        createdByUserId: user.id,
      },
    ]);

    await db.insert(aiRecommendations).values([
      {
        tenantId: groceryOrg.id,
        branchId: chnBranch.id,
        domain: 'grocery',
        category: 'expiry_guard',
        title: 'Run 15% evening markdown on Milk Batch MLK-26-119',
        rationale:
          '22 units of Farm Fresh Toned Milk 1L expire in 3 days at Chennai Flagship. A targeted 15% loyalty coupon recovers cost before spoilage.',
        impactEstimate: '+INR 1,056 waste prevented / 72h',
        requiresHumanApproval: true,
        approvalStatus: 'pending',
        payloadJson: {
          suggestedActions: [
            'Activate 15% evening bundle promo for loyalty members on batch MLK-26-119',
            'Reduce next morning dairy replenishment order by 10 units',
          ],
          safetyDisclaimer: 'Pricing and promotional rules require Branch Manager or Owner approval before activation.',
        },
      },
    ]);

    await db.insert(staffInvitations).values({
      tenantId: groceryOrg.id,
      branchId: cbeBranch.id,
      email: 'priya.manager@kaverifresh.example',
      role: 'branch_manager',
      invitedByUserId: user.id,
      inviteCode: `INV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      status: 'pending',
      expiresAt: addDays(7),
    });

    // 2. Create Clinic Tenant: Meenakshi Care Medical Center (Synthetic Test Records)
    const [clinicOrg] = await db
      .insert(organizations)
      .values({
        name: 'Meenakshi Care Medical Center',
        slug: `meenakshi-care-${suffix}-${crypto.randomBytes(2).toString('hex')}`,
        industry: 'clinic',
        gstin: '33AABCM7712N1Z8',
        phone: '+91 44 2621 9040',
        email: user.email,
        address: '18 Second Avenue, Anna Nagar, Chennai, Tamil Nadu 600040',
        locale: 'en',
        planTier: 'enterprise',
        status: 'active',
        settingsJson: { abdmReady: true, requireDoctorSignatureForRx: true, syntheticMode: true },
      })
      .returning();

    const [annaNagarBranch] = await db
      .insert(branches)
      .values({
        tenantId: clinicOrg.id,
        name: 'Anna Nagar Specialty Polyclinic',
        code: 'ANR-01',
        city: 'Chennai',
        state: 'Tamil Nadu',
        phone: '+91 44 2621 9040',
        address: '18 Second Avenue, Anna Nagar, Chennai 600040',
        isPrimary: true,
      })
      .returning();

    await db.insert(subscriptions).values({
      tenantId: clinicOrg.id,
      planTier: 'enterprise',
      billingCycle: 'annual',
      status: 'active',
      monthlyPriceInr: 14999,
      maxBranches: 50,
      maxUsers: 250,
      aiMonthlyQuota: 15000,
      currentPeriodEnd: addDays(365),
    });

    await db.insert(tenantMemberships).values({
      tenantId: clinicOrg.id,
      branchId: annaNagarBranch.id,
      userId: user.id,
      role: 'platform_super_admin',
      permissionsJson: ['tenant:manage', 'branch:manage', 'team:manage', 'billing:manage', 'ai:approve'],
      status: 'active',
    });

    const [drKavitha, drSenthil] = await db
      .insert(doctors)
      .values([
        {
          tenantId: clinicOrg.id,
          branchId: annaNagarBranch.id,
          fullName: 'Dr. Kavitha Balasubramanian',
          specialization: 'Internal Medicine',
          registrationNo: 'TNMC-84920',
          consultationFee: '600.00',
          avgConsultMin: 15,
          isAvailable: true,
        },
        {
          tenantId: clinicOrg.id,
          branchId: annaNagarBranch.id,
          fullName: 'Dr. Senthil Kumar R.',
          specialization: 'Pediatrics & Family Care',
          registrationNo: 'TNMC-91204',
          consultationFee: '500.00',
          avgConsultMin: 12,
          isAvailable: true,
        },
      ])
      .returning();

    const [pat1, pat2] = await db
      .insert(patients)
      .values([
        {
          tenantId: clinicOrg.id,
          uhid: `SYN-UHID-1001`,
          fullName: 'Raghavan Iyer (Synthetic)',
          dob: '1978-05-14',
          gender: 'male',
          phone: '+91 90000 10001',
          bloodGroup: 'O+',
          allergies: 'None reported',
          consentJson: { shareWithPharmacy: true, shareWithLab: true, aiDocumentationOptIn: true },
          isSynthetic: true,
        },
        {
          tenantId: clinicOrg.id,
          uhid: `SYN-UHID-1002`,
          fullName: 'Divya Krishnan (Synthetic)',
          dob: '1992-09-22',
          gender: 'female',
          phone: '+91 90000 10002',
          bloodGroup: 'B+',
          allergies: 'Sulfa drugs',
          consentJson: { shareWithPharmacy: true, shareWithLab: true, aiDocumentationOptIn: false },
          isSynthetic: true,
        },
      ])
      .returning();

    await db.insert(appointments).values([
      {
        tenantId: clinicOrg.id,
        branchId: annaNagarBranch.id,
        patientId: pat1.id,
        doctorId: drKavitha.id,
        tokenNo: 101,
        appointmentType: 'booked',
        scheduledAt: new Date(),
        status: 'in_consultation',
        estimatedWaitMin: 5,
        chiefComplaint: 'Routine blood pressure review (Synthetic)',
      },
      {
        tenantId: clinicOrg.id,
        branchId: annaNagarBranch.id,
        patientId: pat2.id,
        doctorId: drSenthil.id,
        tokenNo: 102,
        appointmentType: 'walk_in',
        scheduledAt: new Date(),
        status: 'checked_in',
        estimatedWaitMin: 14,
        chiefComplaint: 'Seasonal cough follow-up (Synthetic)',
      },
    ]);

    await db.insert(labTestOrders).values({
      tenantId: clinicOrg.id,
      branchId: annaNagarBranch.id,
      patientId: pat1.id,
      doctorId: drKavitha.id,
      testCode: 'HBA1C-01',
      testName: 'Glycated Hemoglobin (HbA1c)',
      status: 'processing',
    });

    await db.insert(aiRecommendations).values({
      tenantId: clinicOrg.id,
      branchId: annaNagarBranch.id,
      domain: 'clinic',
      category: 'queue_optimization',
      title: 'Rebalance 2 walk-in tokens to reduce OPD wait time',
      rationale:
        'Dr. Kavitha has 18-minute average consult complexity this morning while Dr. Senthil has open walk-in capacity. Shifting non-specialist follow-up inquiries reduces lobby congestion.',
      impactEstimate: '-9 min avg patient wait / morning OPD',
      requiresHumanApproval: true,
      approvalStatus: 'pending',
      payloadJson: {
        suggestedActions: [
          'Notify reception desk to offer next walk-in slot with Dr. Senthil for general family consults',
          'Send automated SMS wait-time update to Token #102',
        ],
        safetyDisclaimer:
          'Operational scheduling recommendation only. AI does not diagnose, triage clinically, or prescribe.',
      },
    });

    await db.insert(auditLogs).values([
      {
        tenantId: groceryOrg.id,
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'tenant.provisioned',
        resourceType: 'organization',
        resourceId: groceryOrg.id,
        metadataJson: { industry: 'grocery', branches: 2, seeded: true },
      },
      {
        tenantId: clinicOrg.id,
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'tenant.provisioned',
        resourceType: 'organization',
        resourceId: clinicOrg.id,
        metadataJson: { industry: 'clinic', syntheticData: true, branches: 1 },
      },
    ]);

    return {
      alreadyProvisioned: false,
      createdCount: 2,
      organizations: [groceryOrg, clinicOrg],
    };
  } catch (error) {
    console.error('Demo workspace provisioning failed:', error);
    throw new Error('Failed to initialize starter organizations in PostgreSQL.', { cause: error });
  }
}
