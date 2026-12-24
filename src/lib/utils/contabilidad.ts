import type {
  ClientBillingFields,
  CostConfig,
  MaintenanceState,
  MonthlyLedgerItem,
  OrderPaymentSettlement,
  PaymentStatus,
  SalesPredictionSummary
} from '$lib/types/purificadora';

export const DEFAULT_COST_CONFIG: CostConfig = {
  precioGarrafon: 21,
  costoTapa: 0.34,
  costoSello: 0.3,
  costoJabonCloro: 0.4,
  rendimientoKmPorLitro: 15,
  precioGasolinaLitro: 25,
  costoJuegoFiltros: 110,
  filtrosPorJuego: 3,
  costoMembranaUnitaria: 1000,
  cantidadMembranas: 2,
  costoLavadoTinacos: 0,
  costoLuzMensual: 0,
  costoAguaMensual: 0
};

export const DEFAULT_MAINTENANCE_STATE: MaintenanceState = {
  lastTinacos: '',
  lastFiltros: '',
  lastMembrana: '',
  garrafonesDesdeFiltros: 0,
  garrafonesDesdeMembrana: 0,
  juegosFiltrosUsadosTotal: 0,
  cambiosOsmosisHistorial: []
};

export function calcularCostosUnitarios(params: {
  config: CostConfig;
  maint: MaintenanceState;
  garrafonesPeriodo: number;
  kmPeriodo: number;
}) {
  const cfg = { ...DEFAULT_COST_CONFIG, ...params.config };
  const garrafones = Math.max(0, Number(params.garrafonesPeriodo) || 0);
  const km = Math.max(0, Number(params.kmPeriodo) || 0);

  const insumosPorGarrafon =
    (Number(cfg.costoTapa) || 0) +
    (Number(cfg.costoSello) || 0) +
    (Number(cfg.costoJabonCloro) || 0);

  const litrosGasolina =
    (Number(cfg.rendimientoKmPorLitro) || 0) > 0
      ? km / Number(cfg.rendimientoKmPorLitro)
      : 0;
  const costoGasolinaTotal = litrosGasolina * (Number(cfg.precioGasolinaLitro) || 0);
  const gasolinaPorGarrafon = garrafones > 0 ? costoGasolinaTotal / garrafones : 0;

  const baseGarrafonesFiltros = Math.max(
    Number(params.maint.garrafonesDesdeFiltros) || 0,
    garrafones
  );
  const filtrosPorGarrafon =
    baseGarrafonesFiltros > 0
      ? (Number(cfg.costoJuegoFiltros) || 0) / baseGarrafonesFiltros
      : 0;

  const costoTotalOsmosis =
    (Number(cfg.costoMembranaUnitaria) || 0) * (Number(cfg.cantidadMembranas) || 2);
  const baseGarrafonesOsmosis = Math.max(
    Number(params.maint.garrafonesDesdeMembrana) || 0,
    garrafones
  );
  const osmosisPorGarrafon =
    baseGarrafonesOsmosis > 0 ? costoTotalOsmosis / baseGarrafonesOsmosis : 0;

  const fijosMensuales =
    (Number(cfg.costoLuzMensual) || 0) +
    (Number(cfg.costoAguaMensual) || 0) +
    (Number(cfg.costoLavadoTinacos) || 0);
  const fijosPorGarrafon = garrafones > 0 ? fijosMensuales / garrafones : 0;

  const costoUnitarioReal =
    insumosPorGarrafon +
    gasolinaPorGarrafon +
    filtrosPorGarrafon +
    osmosisPorGarrafon +
    fijosPorGarrafon;

  const precioVenta = Number(cfg.precioGarrafon) || 21;
  const utilidadUnitaria = precioVenta - costoUnitarioReal;
  const ingresosTotales = garrafones * precioVenta;
  const costoTotalPeriodo = garrafones * costoUnitarioReal;
  const utilidadNetaPeriodo = ingresosTotales - costoTotalPeriodo;

  return {
    insumosPorGarrafon,
    gasolinaPorGarrafon,
    filtrosPorGarrafon,
    osmosisPorGarrafon,
    fijosPorGarrafon,
    costoUnitarioReal,
    utilidadUnitaria,
    ingresosTotales,
    costoTotalPeriodo,
    utilidadNetaPeriodo,
    litrosGasolina,
    costoGasolinaTotal,
    costoTotalOsmosis
  };
}

export function construirInformeMensual(
  monthKey: string,
  record: MonthlyLedgerItem | undefined,
  config: CostConfig
): MonthlyLedgerItem {
  const cfg = { ...DEFAULT_COST_CONFIG, ...config };
  const garrafonesVendidos = Number(record?.garrafonesVendidos) || 0;
  const kmRecorridos = Number(record?.kmRecorridos) || 0;
  const juegosFiltrosUsados = Number(record?.juegosFiltrosUsados) || 0;
  const cambiosOsmosisFechas = Array.isArray(record?.cambiosOsmosisFechas)
    ? record.cambiosOsmosisFechas
    : [];

  const ingresosEstimados = garrafonesVendidos * (Number(cfg.precioGarrafon) || 21);
  const costoInsumosDirectos =
    garrafonesVendidos *
    ((Number(cfg.costoTapa) || 0) +
      (Number(cfg.costoSello) || 0) +
      (Number(cfg.costoJabonCloro) || 0));

  const litros =
    (Number(cfg.rendimientoKmPorLitro) || 0) > 0
      ? kmRecorridos / Number(cfg.rendimientoKmPorLitro)
      : 0;
  const costoGasolina = litros * (Number(cfg.precioGasolinaLitro) || 0);
  const costoFiltros = juegosFiltrosUsados * (Number(cfg.costoJuegoFiltros) || 110);
  const costoOsmosis =
    cambiosOsmosisFechas.length *
    ((Number(cfg.costoMembranaUnitaria) || 1000) * (Number(cfg.cantidadMembranas) || 2));
  const costoFijosProrrateados =
    (Number(cfg.costoLuzMensual) || 0) +
    (Number(cfg.costoAguaMensual) || 0) +
    (Number(cfg.costoLavadoTinacos) || 0);

  const costoTotal =
    costoInsumosDirectos +
    costoGasolina +
    costoFiltros +
    costoOsmosis +
    costoFijosProrrateados;

  const utilidadNeta = ingresosEstimados - costoTotal;

  return {
    monthKey,
    garrafonesVendidos,
    kmRecorridos,
    juegosFiltrosUsados,
    cambiosOsmosisFechas,
    ingresosEstimados,
    costoInsumosDirectos,
    costoGasolina,
    costoFiltros,
    costoOsmosis,
    costoFijosProrrateados,
    costoTotal,
    utilidadNeta,
    cobradoReal: Number(record?.cobradoReal) || 0,
    saldoGeneradoMes: Number(record?.saldoGeneradoMes) || 0
  };
}

// --- Helpers de tarifa libre, saldos a favor/en contra y predicción ---

function redondearMoneda(valor: number): number {
  return Math.round((Number(valor) || 0) * 100) / 100;
}

export function obtenerPrecioCliente(
  client: ClientBillingFields | undefined,
  config?: CostConfig
): number {
  const tarifaCliente = Number(client?.precioGarrafon);
  if (Number.isFinite(tarifaCliente) && tarifaCliente > 0) {
    return tarifaCliente;
  }
  const baseConfig = Number(config?.precioGarrafon);
  return Number.isFinite(baseConfig) && baseConfig > 0
    ? baseConfig
    : DEFAULT_COST_CONFIG.precioGarrafon;
}

export function calcularLiquidacionEntrega(params: {
  garrafones: number;
  precioUnitario: number;
  montoRecibido: number;
  saldoActualCliente?: number;
  aplicarCambioASaldo?: boolean;
}): OrderPaymentSettlement {
  const garrafones = Math.max(0, Number(params.garrafones) || 0);
  const precioUnitario = Math.max(0, Number(params.precioUnitario) || 0);
  const totalPedido = redondearMoneda(garrafones * precioUnitario);
  const montoRecibido = Math.max(0, Number(params.montoRecibido) || 0);
  const saldoActual = redondearMoneda(params.saldoActualCliente || 0);
  const aplicarCambioASaldo = Boolean(params.aplicarCambioASaldo);

  const diferencia = redondearMoneda(totalPedido - montoRecibido);
  let cambioEntregado = 0;
  let saldoGenerado = 0;
  let estadoPago: PaymentStatus = 'pagado';

  if (montoRecibido <= 0 && totalPedido > 0) {
    saldoGenerado = totalPedido;
    estadoPago = 'pendiente';
  } else if (diferencia > 0) {
    saldoGenerado = diferencia;
    estadoPago = 'parcial';
  } else if (diferencia < 0) {
    const sobrante = redondearMoneda(Math.abs(diferencia));
    if (aplicarCambioASaldo) {
      saldoGenerado = -sobrante; // negativo = saldo a favor del cliente
      estadoPago = 'saldo_a_favor';
    } else {
      cambioEntregado = sobrante;
      saldoGenerado = 0;
      estadoPago = 'pagado';
    }
  } else {
    estadoPago = 'pagado';
  }

  const nuevoSaldoCliente = redondearMoneda(saldoActual + saldoGenerado);

  return {
    precioUnitario,
    totalPedido,
    montoPagado: redondearMoneda(montoRecibido),
    cambioEntregado,
    aplicarCambioASaldo,
    saldoGenerado,
    nuevoSaldoCliente,
    estadoPago
  };
}

export function describirSaldoCuenta(saldoCuenta?: number): {
  estado: 'corriente' | 'debe' | 'a_favor';
  monto: number;
  etiqueta: string;
} {
  const saldo = redondearMoneda(saldoCuenta || 0);
  if (saldo > 0) {
    return { estado: 'debe', monto: saldo, etiqueta: `Debe $${saldo.toFixed(2)}` };
  }
  if (saldo < 0) {
    const favor = Math.abs(saldo);
    return { estado: 'a_favor', monto: favor, etiqueta: `A favor $${favor.toFixed(2)}` };
  }
  return { estado: 'corriente', monto: 0, etiqueta: 'Al corriente' };
}

export interface ClientForecastInput extends ClientBillingFields {
  defaultGarafones?: number;
  garrafonesHistory?: number[];
  frecuenciaDias?: number;
  lastDelivery?: string;
  history?: string[];
  activo?: boolean;
}

function parseLocalDate(dateStr?: string): Date | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const d = new Date(`${dateStr}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function getClientForecastQty(client: ClientForecastInput): number {
  if (Array.isArray(client.garrafonesHistory) && client.garrafonesHistory.length > 0) {
    const valid = client.garrafonesHistory
      .map(n => Number(n) || 0)
      .filter(n => n > 0);
    if (valid.length > 0) {
      return valid.reduce((acc, n) => acc + n, 0) / valid.length;
    }
  }
  return Math.max(0, Number(client.defaultGarafones) || 0);
}

function getDormancyFactor(daysSinceLast: number, freq: number): number {
  if (daysSinceLast > freq * 4) return 0;
  if (daysSinceLast > freq * 3) return 0.15;
  if (daysSinceLast > freq * 2) return 0.4;
  return 1;
}

function countScheduledCyclesInWindow(
  lastDate: Date | null,
  freq: number,
  today: Date,
  windowDays: number
): number {
  const msPerDay = 1000 * 60 * 60 * 24;
  if (!lastDate) {
    return 0.25;
  }

  const daysSinceLast = Math.max(
    0,
    Math.floor((today.getTime() - lastDate.getTime()) / msPerDay)
  );
  const dormancy = getDormancyFactor(daysSinceLast, freq);
  if (dormancy === 0) return 0;

  const endWindow = new Date(today.getTime() + windowDays * msPerDay);
  let nextDue = new Date(lastDate.getTime() + freq * msPerDay);

  if (nextDue < today) {
    nextDue = new Date(today.getTime());
  }

  let hits = 0;
  while (nextDue <= endWindow) {
    hits += 1;
    nextDue = new Date(nextDue.getTime() + freq * msPerDay);
  }

  return hits * dormancy;
}

export function calcularPrediccionVentas(
  clients: ClientForecastInput[],
  config?: CostConfig
): SalesPredictionSummary {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const msPerDay = 1000 * 60 * 60 * 24;

  let diaGar = 0;
  let diaIng = 0;
  let semanaGar = 0;
  let semanaIng = 0;
  let mesGar = 0;
  let mesIng = 0;
  let activos = 0;

  for (const c of clients) {
    if (c.activo === false) continue;
    const qty = getClientForecastQty(c);
    if (qty <= 0) continue;

    const freq = Math.max(1, Number(c.frecuenciaDias) || 7);
    const precio = obtenerPrecioCliente(c, config);
    const lastDate = parseLocalDate(c.lastDelivery || c.history?.[0]);

    const daysSinceLast = lastDate
      ? Math.max(0, Math.floor((today.getTime() - lastDate.getTime()) / msPerDay))
      : freq * 5;
    const dormancy = getDormancyFactor(daysSinceLast, freq);

    const dueToday = Boolean(lastDate) && daysSinceLast >= freq && dormancy > 0;
    const conversionHoy = !lastDate
      ? 0
      : daysSinceLast === freq
        ? 1
        : 0.5 * dormancy;
    const hDia = dueToday ? conversionHoy : 0;
    const hSem = countScheduledCyclesInWindow(lastDate, freq, today, 7);
    const hMes = countScheduledCyclesInWindow(lastDate, freq, today, 30);

    diaGar += qty * hDia;
    diaIng += qty * hDia * precio;

    semanaGar += qty * hSem;
    semanaIng += qty * hSem * precio;

    mesGar += qty * hMes;
    mesIng += qty * hMes * precio;

    activos += 1;
  }

  return {
    dia: {
      garrafonesConservador: Math.floor(diaGar * 0.75),
      garrafonesProbable: Math.round(diaGar),
      ingresoProbable: redondearMoneda(diaIng)
    },
    semana: {
      garrafonesConservador: Math.floor(semanaGar * 0.8),
      garrafonesProbable: Math.round(semanaGar),
      ingresoProbable: redondearMoneda(semanaIng)
    },
    mes: {
      garrafonesConservador: Math.floor(mesGar * 0.8),
      garrafonesProbable: Math.round(mesGar),
      ingresoProbable: redondearMoneda(mesIng)
    },
    clientesActivosEvaluados: activos
  };
}