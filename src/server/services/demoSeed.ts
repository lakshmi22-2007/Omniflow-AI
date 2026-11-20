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
  inventoryMovements,
  labTestOrders,
  organizations,
  patients,
  productCategories,
  products,
  productVariants,
  purchaseOrderItems,
  purchaseOrders,
  salesOrders,
  staffInvitations,
  subscriptions,
  suppliers,
  tenantMemberships,
  unitConversions,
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

    // Seed Grocery Categories, Products, Variants, Unit Conversions, Batches & Stock Movements
    const [catStaples, catDairy] = await db
      .insert(productCategories)
      .values([
        {
          tenantId: groceryOrg.id,
          name: 'Staples & Grains',
          slug: 'staples-grains',
          description: 'Rice, pulses, cold-pressed oils, and dry pantry staples',
          hsnPrefix: '1006',
          defaultGstRate: '5.00',
          isActive: true,
        },
        {
          tenantId: groceryOrg.id,
          name: 'Fresh Dairy & Bakery',
          slug: 'dairy-bakery',
          description: 'Chilled milk, curd, paneer, and daily artisan bakery lines',
          hsnPrefix: '0401',
          defaultGstRate: '5.00',
          isActive: true,
        },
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
          brand: 'Cauvery Heritage',
          description: 'Aged single-boiled Tamil Nadu Ponni rice in retail 5kg pack',
          hsnCode: '100630',
          baseUnit: 'pack',
          gstRate: '5.00',
          costPrice: '310.00',
          sellingPrice: '385.00',
          mrp: '410.00',
          reorderLevel: 25,
          trackExpiry: true,
        },
        {
          tenantId: groceryOrg.id,
          categoryId: catDairy.id,
          sku: 'KFM-MILK-1L',
          barcode: '8901234500228',
          name: 'Farm Fresh Toned Milk 1L',
          brand: 'Kaveri Farms',
          description: 'Pasteurized 3% fat chilled toned milk pouch',
          hsnCode: '040120',
          baseUnit: 'ltr',
          gstRate: '0.00',
          costPrice: '48.00',
          sellingPrice: '58.00',
          mrp: '60.00',
          reorderLevel: 40,
          trackExpiry: true,
        },
        {
          tenantId: groceryOrg.id,
          categoryId: catStaples.id,
          sku: 'KFM-OIL-1L',
          barcode: '8901234500334',
          name: 'Cold-Pressed Gingelly Oil 1L',
          brand: 'Idhayam Artisanal',
          description: 'Wood-pressed sesame oil in food-grade 1L bottle',
          hsnCode: '151550',
          baseUnit: 'ltr',
          gstRate: '5.00',
          costPrice: '325.00',
          sellingPrice: '420.00',
          mrp: '450.00',
          reorderLevel: 20,
          trackExpiry: true,
        },
      ])
      .returning();

    await db.insert(productVariants).values([
      {
        tenantId: groceryOrg.id,
        productId: prodRice.id,
        variantName: 'Wholesale 25kg Sack (5 x 5kg)',
        sku: 'KFM-RICE-25K',
        barcode: '8901234500119',
        unitName: 'sack',
        conversionFactorToBase: '5.0000',
        costPrice: '1500.00',
        sellingPrice: '1850.00',
        mrp: '2050.00',
        isActive: true,
      },
      {
        tenantId: groceryOrg.id,
        productId: prodOil.id,
        variantName: 'Carton Case of 12 x 1L',
        sku: 'KFM-OIL-C12',
        barcode: '8901234500341',
        unitName: 'case',
        conversionFactorToBase: '12.0000',
        costPrice: '3780.00',
        sellingPrice: '4860.00',
        mrp: '5400.00',
        isActive: true,
      },
    ]);

    await db.insert(unitConversions).values([
      {
        tenantId: groceryOrg.id,
        productId: null,
        fromUnit: 'kg',
        toUnit: 'g',
        multiplier: '1000.0000',
        notes: 'Standard metric weight conversion',
      },
      {
        tenantId: groceryOrg.id,
        productId: null,
        fromUnit: 'ltr',
        toUnit: 'ml',
        multiplier: '1000.0000',
        notes: 'Standard metric volume conversion',
      },
      {
        tenantId: groceryOrg.id,
        productId: prodRice.id,
        fromUnit: 'sack',
        toUnit: 'pack',
        multiplier: '5.0000',
        notes: '1 wholesale 25kg rice sack equals 5 x 5kg retail packs',
      },
      {
        tenantId: groceryOrg.id,
        productId: prodOil.id,
        fromUnit: 'case',
        toUnit: 'ltr',
        multiplier: '12.0000',
        notes: '1 distributor oil carton equals 12 x 1L bottles',
      },
    ]);

    const [batchRice, batchMilk, batchOil] = await db
      .insert(inventoryBatches)
      .values([
        {
          tenantId: groceryOrg.id,
          branchId: chnBranch.id,
          productId: prodRice.id,
          batchNo: 'BCH-26-11A',
          manufactureDate: isoDateOffset(-20),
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
          manufactureDate: isoDateOffset(-2),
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
          manufactureDate: isoDateOffset(-15),
          expiryDate: isoDateOffset(180),
          qtyOnHand: 34,
          costPrice: '325.00',
          mrp: '450.00',
        },
      ])
      .returning();

    await db.insert(inventoryMovements).values([
      {
        tenantId: groceryOrg.id,
        branchId: chnBranch.id,
        productId: prodRice.id,
        batchId: batchRice.id,
        movementType: 'opening',
        qtyDelta: 68,
        unitUsed: 'pack',
        convertedBaseQty: '68.0000',
        unitCost: '310.00',
        reason: 'Opening stock audit — Chennai Flagship',
        referenceNo: 'OPEN-CHN-001',
        createdByUserId: user.id,
      },
      {
        tenantId: groceryOrg.id,
        branchId: chnBranch.id,
        productId: prodMilk.id,
        batchId: batchMilk.id,
        movementType: 'purchase_in',
        qtyDelta: 22,
        unitUsed: 'ltr',
        convertedBaseQty: '22.0000',
        unitCost: '48.00',
        reason: 'Morning dairy cold-chain receipt',
        referenceNo: 'GRN-MLK-119',
        createdByUserId: user.id,
      },
      {
        tenantId: groceryOrg.id,
        branchId: cbeBranch.id,
        productId: prodOil.id,
        batchId: batchOil.id,
        movementType: 'opening',
        qtyDelta: 34,
        unitUsed: 'ltr',
        convertedBaseQty: '34.0000',
        unitCost: '325.00',
        reason: 'Opening stock audit — Coimbatore Express',
        referenceNo: 'OPEN-CBE-002',
        createdByUserId: user.id,
      },
    ]);

    const [supCauvery, supDairy, supOil] = await db
      .insert(suppliers)
      .values([
        {
          tenantId: groceryOrg.id,
          name: 'Cauvery Agro Distributors Pvt Ltd',
          gstin: '33AABCC9042K1Z1',
          contactName: 'S. Karthikeyan',
          phone: '+91 98400 71234',
          email: 'dispatch@cauveryagro.example',
          city: 'Thanjavur',
          address: '14 Mill Road, Industrial Estate, Thanjavur, TN 613004',
          leadTimeDays: 2,
          paymentTermsDays: 15,
          notes: 'Primary staples & Ponni rice wholesale partner; morning dock slot 06:00–09:00.',
          isActive: true,
        },
        {
          tenantId: groceryOrg.id,
          name: 'Nilgiri Cold-Chain Dairy Cooperative',
          gstin: '33AADCN4108P1Z4',
          contactName: 'Revathi Balasubramanian',
          phone: '+91 98422 55310',
          email: 'orders@nilgiridairy.example',
          city: 'Coimbatore',
          address: '88 Mettupalayam Road, Chilling Plant 2, Coimbatore, TN 641043',
          leadTimeDays: 1,
          paymentTermsDays: 7,
          notes: 'Daily refrigerated van dispatch; temperature-logged crates required.',
          isActive: true,
        },
        {
          tenantId: groceryOrg.id,
          name: 'Madurai Wood-Press Oil Mills',
          gstin: '33AAEFM6219L1Z9',
          contactName: 'V. Muruganandam',
          phone: '+91 94430 88219',
          email: 'sales@maduraioils.example',
          city: 'Madurai',
          address: '219 Sivagangai Main Road, Madurai, TN 625020',
          leadTimeDays: 4,
          paymentTermsDays: 30,
          notes: 'Supplies cold-pressed gingelly and groundnut oils in 12-bottle cartons.',
          isActive: true,
        },
      ])
      .returning();

    const [poRiceReceived, poMilkOrdered, poOilDraft] = await db
      .insert(purchaseOrders)
      .values([
        {
          tenantId: groceryOrg.id,
          branchId: chnBranch.id,
          supplierId: supCauvery.id,
          poNumber: `PO-${suffix.toUpperCase()}-2601`,
          status: 'received',
          orderDate: isoDateOffset(-6),
          expectedDeliveryDate: isoDateOffset(-4),
          paymentDueDate: isoDateOffset(9),
          receivedAt: addDays(-4),
          subtotal: '15500.00',
          taxTotal: '775.00',
          grandTotal: '16275.00',
          notes: 'Monthly Ponni boiled rice replenishment for Chennai Flagship',
          createdByUserId: user.id,
        },
        {
          tenantId: groceryOrg.id,
          branchId: chnBranch.id,
          supplierId: supDairy.id,
          poNumber: `PO-${suffix.toUpperCase()}-2602`,
          status: 'ordered',
          orderDate: isoDateOffset(0),
          expectedDeliveryDate: isoDateOffset(1),
          paymentDueDate: isoDateOffset(7),
          subtotal: '2880.00',
          taxTotal: '0.00',
          grandTotal: '2880.00',
          notes: 'Urgent replenishment for low-stock Farm Fresh Toned Milk 1L',
          createdByUserId: user.id,
        },
        {
          tenantId: groceryOrg.id,
          branchId: cbeBranch.id,
          supplierId: supOil.id,
          poNumber: `PO-${suffix.toUpperCase()}-2603`,
          status: 'draft',
          orderDate: isoDateOffset(0),
          expectedDeliveryDate: isoDateOffset(4),
          paymentDueDate: isoDateOffset(30),
          subtotal: '7800.00',
          taxTotal: '390.00',
          grandTotal: '8190.00',
          notes: 'Coimbatore branch festival stock draft — awaiting branch manager confirmation',
          createdByUserId: user.id,
        },
      ])
      .returning();

    await db.insert(purchaseOrderItems).values([
      {
        tenantId: groceryOrg.id,
        purchaseOrderId: poRiceReceived.id,
        productId: prodRice.id,
        orderedQty: 50,
        receivedQty: 50,
        unitName: 'pack',
        unitCost: '310.00',
        gstRate: '5.00',
        lineTotal: '16275.00',
        batchNo: 'BCH-26-11A',
        expiryDate: isoDateOffset(140),
      },
      {
        tenantId: groceryOrg.id,
        purchaseOrderId: poMilkOrdered.id,
        productId: prodMilk.id,
        orderedQty: 60,
        receivedQty: 0,
        unitName: 'ltr',
        unitCost: '48.00',
        gstRate: '0.00',
        lineTotal: '2880.00',
        batchNo: 'MLK-26-124',
        expiryDate: isoDateOffset(7),
      },
      {
        tenantId: groceryOrg.id,
        purchaseOrderId: poOilDraft.id,
        productId: prodOil.id,
        orderedQty: 24,
        receivedQty: 0,
        unitName: 'ltr',
        unitCost: '325.00',
        gstRate: '5.00',
        lineTotal: '8190.00',
        batchNo: 'OIL-26-118',
        expiryDate: isoDateOffset(195),
      },
    ]);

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
