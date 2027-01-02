// Small builders for RMA histories used by the charge tests.

let counter = 0;

/** One history row. `minute` orders the rows; rows with the same minute share a timestamp. */
export function row(
  status: string,
  item: string | null,
  details: Record<string, any> = {},
  minute = 0
) {
  counter += 1;
  return {
    _id: `row-${counter}`,
    status,
    updatedAt: new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString(),
    details: item === null ? { ...details } : { ...details, item },
  };
}

export function unit(serialNumber: string, serviceCharge = 0, status = "in_for_service") {
  return { serialNumber, serviceCharge, status, inWarranty: false };
}

export function rma(options: {
  units?: ReturnType<typeof unit>[];
  overallServiceCharge?: number;
  statusUpdates?: any[];
  payments?: any[];
}) {
  return {
    rmaCode: "RMA-TEST-1",
    overallServiceCharge: options.overallServiceCharge ?? 0,
    servicedProducts: [
      { productName: "Router", modelNo: "R1", items: options.units ?? [unit("SN1")] },
    ],
    statusUpdates: options.statusUpdates ?? [],
    payments: options.payments ?? [],
  };
}

/** A unit sent out by courier and received back, as the web form stores it. */
export function sentAndReturned(
  serial: string,
  amounts: { outbound?: number; inbound?: number; service?: number },
  startMinute = 0
) {
  return [
    row("gone_for_service", serial, {
      docketNumber: `OUT-${serial}`,
      trackingNumber: `OUT-${serial}`,
      courierName: "BlueDart",
      outboundCourierCharge: amounts.outbound ?? 0,
    }, startMinute),
    row("back_from_service", serial, {
      inboundDocketNumber: `IN-${serial}`,
      docketNumber: `IN-${serial}`,
      courierName: "DTDC",
      inboundCourierCharge: amounts.inbound ?? 0,
      courierCharge: amounts.inbound ?? 0,
      serviceChargeOnReturn: amounts.service ?? 0,
      repairCost: amounts.service ?? 0,
    }, startMinute + 1),
  ];
}

/** A unit closed as repaired with parts lines, as the web form stores it. */
export function closedRepaired(serial: string, parts: Array<[string, number]>, minute = 10) {
  const total = parts.reduce((sum, [, cost]) => sum + cost, 0);
  return row("closed", serial, {
    resolution: "repaired",
    handoverNotes: "Handed over to customer.",
    partsAndServices: parts.map(([name, cost]) => ({ name, cost: String(cost) })),
    totalAmount: total.toFixed(2),
    paymentMode: "cash",
  }, minute);
}
