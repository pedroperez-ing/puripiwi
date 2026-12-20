export interface CostConfig {
  precioGarrafon: number;
  costoTapa: number;
  costoSello: number;
  costoJabonCloro: number;
  rendimientoKmPorLitro: number;
  precioGasolinaLitro: number;
  costoJuegoFiltros: number;
  filtrosPorJuego: number;
  costoMembranaUnitaria: number;
  cantidadMembranas: number;
  costoLavadoTinacos: number;
  costoLuzMensual: number;
  costoAguaMensual: number;
}

export interface OsmosisChangeRecord {
  date: string;
  garrafonesCicloAnterior: number;
}

export interface MaintenanceState {
  lastTinacos: string;
  lastFiltros: string;
  lastMembrana: string;
  garrafonesDesdeFiltros: number;
  garrafonesDesdeMembrana: number;
  juegosFiltrosUsadosTotal: number;
  cambiosOsmosisHistorial: OsmosisChangeRecord[];
}

export interface SalesCounters {
  semanaActual: number;
  semanaAnterior: number;
  weekKey?: string;
  mesActual: number;
  mesAnterior: number;
  monthKey?: string;
  anioActual: number;
  anioAnterior: number;
  yearKey?: string;
  kmSemanaActual?: number;
  kmSemanaAnterior?: number;
  kmMesActual?: number;
  kmMesAnterior?: number;
  kmAnioActual?: number;
  kmAnioAnterior?: number;
  // Nuevos campos opcionales para separar ventas vs. cobrado real en caja
  cobradoSemanaActual?: number;
  cobradoMesActual?: number;
  cobradoAnioActual?: number;
}

export interface MonthlyLedgerItem {
  monthKey: string;
  garrafonesVendidos: number;
  kmRecorridos: number;
  juegosFiltrosUsados: number;
  cambiosOsmosisFechas: string[];
  ingresosEstimados: number;
  costoInsumosDirectos: number;
  costoGasolina: number;
  costoFiltros: number;
  costoOsmosis: number;
  costoFijosProrrateados: number;
  costoTotal: number;
  utilidadNeta: number;
  // Nuevos campos opcionales para cartera y cobro real
  cobradoReal?: number;
  saldoGeneradoMes?: number;
}

export interface AccountingReportDoc {
  months: Record<string, MonthlyLedgerItem>;
  osmosisDatesAllTime: OsmosisChangeRecord[];
  totalFiltrosAllTime: number;
}

// --- Nuevos tipos para tarifa libre por cliente, saldos y predicción ---

export type PaymentStatus = 'pagado' | 'parcial' | 'pendiente' | 'saldo_a_favor';

/**
 * Campos de facturación y saldo en el perfil del cliente.
 * Convención de `saldoCuenta`:
 *   > 0  => el cliente te debe (en contra)
 *   < 0  => tú le debes al cliente (saldo a favor)
 *   === 0 => al corriente
 */
export interface ClientBillingFields {
  precioGarrafon?: number;
  saldoCuenta?: number;
  entregasConSaldo?: number;
  ultimaActualizacionSaldo?: string;
}

/**
 * Resultado calculado al liquidar una entrega en el modal de "Entregado".
 */
export interface OrderPaymentSettlement {
  precioUnitario: number;
  totalPedido: number;
  montoPagado: number;
  cambioEntregado: number;
  aplicarCambioASaldo: boolean;
  /** Diferencia que se suma al `saldoCuenta` del cliente (+ deuda, - a favor). */
  saldoGenerado: number;
  /** Saldo final estimado del cliente tras esta entrega. */
  nuevoSaldoCliente: number;
  estadoPago: PaymentStatus;
}

export interface SalesPredictionPeriod {
  garrafonesConservador: number;
  garrafonesProbable: number;
  ingresoProbable: number;
}

export interface SalesPredictionSummary {
  dia: SalesPredictionPeriod;
  semana: SalesPredictionPeriod;
  mes: SalesPredictionPeriod;
  clientesActivosEvaluados: number;
}