<script lang="ts">
  import { onMount } from 'svelte';
  import { db } from '$lib/firebase';
  import {
    collection,
    getDocs,
    getDoc,
    setDoc,
    deleteDoc,
    doc,
    updateDoc,
    serverTimestamp
  } from 'firebase/firestore';
  import {
    DEFAULT_COST_CONFIG,
    DEFAULT_MAINTENANCE_STATE,
    calcularLiquidacionEntrega,
    construirInformeMensual,
    describirSaldoCuenta,
    obtenerPrecioCliente
  } from '$lib/utils/contabilidad';
  import type {
    AccountingReportDoc,
    CostConfig,
    MaintenanceState,
    OrderPaymentSettlement
  } from '$lib/types/purificadora';

  interface Client {
    id: string;
    name: string;
    phone: string;
    address: string;
    mapLink: string;
    lat?: number | null;
    lng?: number | null;
    defaultGarafones: number;
    garrafonesHistory?: number[];
    prestados: number;
    rotos: number;
    frecuenciaDias: number;
    lastDelivery: string;
    history: string[];
    precioGarrafon?: number;
    saldoCuenta?: number;
    entregasConSaldo?: number;
    ultimaActualizacionSaldo?: string;
  }

  interface Order {
    id: string;
    clientId: string;
    clientName: string;
    clientPhone?: string;
    address: string;
    mapLink: string;
    garafones: number;
    clientPrecioGarrafon?: number;
    clientSaldoCuenta?: number;
    scheduledFor?: string; // 'YYYY-MM-DD'
    isFutureOrder?: boolean;
    status: 'pendiente' | 'entregado';
    createdAt: any;
  }

  const BASE_COORDS = { lat: 19.506519, lng: -99.015168 };

  let orders = $state<Order[]>([]);
  let clients = $state<Client[]>([]);
  let costConfig = $state<CostConfig>({ ...DEFAULT_COST_CONFIG });
  let loading = $state(true);
  let showNewOrderModal = $state(false);
  let selectedClientId = $state('');
  let customGarafones = $state(2);
  let orderScheduledDate = $state('');

  // Estados para editar un pedido pendiente
  let showEditOrderModal = $state(false);
  let orderToEdit = $state<Order | null>(null);
  let editGarafones = $state(1);
  let editUnitPrice = $state(25);
  let editScheduledDate = $state('');
  let editingOrder = $state(false);

  // Estados para el Modal de "Doble Check" de Entrega, Envases y Cobro
  let showDeliverModal = $state(false);
  let orderToDeliver = $state<Order | null>(null);
  let emptyReturned = $state(0);
  let brokenReturned = $state(0);
  let deliverUnitPrice = $state(25);
  let amountReceived = $state(0);
  let applyChangeAsCredit = $state(false);
  let delivering = $state(false);
  let creatingOrder = $state(false);

  onMount(async () => {
    await fetchData();
  });

  async function fetchData() {
    try {
      loading = true;
      const [clientSnap, orderSnap, costsSnap] = await Promise.all([
        getDocs(collection(db, 'clients')),
        getDocs(collection(db, 'orders')),
        getDoc(doc(db, 'config', 'costs'))
      ]);
      clients = clientSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Client[];
      orders = orderSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Order[];
      if (costsSnap.exists()) {
        costConfig = { ...DEFAULT_COST_CONFIG, ...(costsSnap.data() as Partial<CostConfig>) };
      }
    } catch (error) {
      console.error('Error al cargar datos de ruta:', error);
    } finally {
      loading = false;
    }
  }

  function formatDateKey(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function getTodayDateKey(): string {
    return formatDateKey(new Date());
  }

  function addDaysToDateKey(baseKey: string, daysToAdd: number): string {
    const base = new Date(`${baseKey || getTodayDateKey()}T00:00:00`);
    if (Number.isNaN(base.getTime())) return getTodayDateKey();
    base.setDate(base.getDate() + daysToAdd);
    return formatDateKey(base);
  }

  function getOrderScheduledKey(order: Order): string {
    if (order.scheduledFor && /^\d{4}-\d{2}-\d{2}$/.test(order.scheduledFor)) {
      return order.scheduledFor;
    }
    return getTodayDateKey();
  }

  function isFutureScheduledOrder(order: Order, todayKey = getTodayDateKey()): boolean {
    return getOrderScheduledKey(order) > todayKey;
  }

  function formatScheduledLabel(dateKey: string, todayKey = getTodayDateKey()): string {
    if (dateKey === todayKey) return 'Hoy';
    const tomorrowKey = addDaysToDateKey(todayKey, 1);
    if (dateKey === tomorrowKey) return 'Mañana';

    const parsed = new Date(`${dateKey}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return dateKey;

    const todayDate = new Date(`${todayKey}T00:00:00`);
    const diffDays = Math.round((parsed.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
    const formatted = parsed.toLocaleDateString('es-MX', {
      weekday: 'short',
      day: 'numeric',
      month: 'short'
    });

    if (diffDays > 1) {
      return `${formatted} (en ${diffDays} días)`;
    }
    return formatted;
  }

  function getWeekMondayKey(date: Date): string {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
  }

  function getPrevWeekMondayKey(date: Date): string {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 7);
    return getWeekMondayKey(d);
  }

  function getMonthKey(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  function getPrevMonthKey(date: Date): string {
    const d = new Date(date.getFullYear(), date.getMonth() - 1, 1);
    return getMonthKey(d);
  }

  function getYearKey(date: Date): string {
    return `${date.getFullYear()}`;
  }

  function getPrevYearKey(date: Date): string {
    return `${date.getFullYear() - 1}`;
  }

  function getOrderUnitPrice(order: Order): number {
    if (typeof order.clientPrecioGarrafon === 'number' && order.clientPrecioGarrafon > 0) {
      return order.clientPrecioGarrafon;
    }
    const client = clients.find(c => c.id === order.clientId);
    return obtenerPrecioCliente(client, costConfig);
  }

  function getOrderClientBalance(order: Order): number {
    const client = clients.find(c => c.id === order.clientId);
    if (client && typeof client.saldoCuenta === 'number') {
      return client.saldoCuenta;
    }
    return Number(order.clientSaldoCuenta) || 0;
  }

  function openEditOrderModal(order: Order) {
    if (editingOrder || delivering || creatingOrder) return;
    orderToEdit = order;
    editGarafones = Math.max(1, Number(order.garafones) || 1);
    editUnitPrice = getOrderUnitPrice(order);
    editScheduledDate = getOrderScheduledKey(order);
    showEditOrderModal = true;
  }

  function adjustEditGarafones(delta: number) {
    editGarafones = Math.max(1, (Number(editGarafones) || 1) + delta);
  }

  async function handleSaveOrderEdit(e: Event) {
    e.preventDefault();
    if (!orderToEdit || editingOrder) return;

    const nextQty = Math.max(1, Math.floor(Number(editGarafones) || 1));
    const nextPrice = Math.max(0, Number(editUnitPrice) || 0);
    const todayKey = getTodayDateKey();
    const nextScheduledFor = /^\d{4}-\d{2}-\d{2}$/.test(editScheduledDate)
      ? editScheduledDate
      : todayKey;
    const nextIsFutureOrder = nextScheduledFor > todayKey;

    editingOrder = true;
    try {
      const targetId = orderToEdit.id;
      await updateDoc(doc(db, 'orders', targetId), {
        garafones: nextQty,
        clientPrecioGarrafon: nextPrice,
        scheduledFor: nextScheduledFor,
        isFutureOrder: nextIsFutureOrder
      });

      orders = orders.map(o =>
        o.id === targetId
          ? {
              ...o,
              garafones: nextQty,
              clientPrecioGarrafon: nextPrice,
              scheduledFor: nextScheduledFor,
              isFutureOrder: nextIsFutureOrder
            }
          : o
      );

      showEditOrderModal = false;
      orderToEdit = null;
    } catch (error: any) {
      console.error('Error al editar pedido:', error);
      alert(
        `No se pudo actualizar el pedido (${error?.code || error?.message || 'error de red'}). Revisa tu conexión e intenta de nuevo.`
      );
    } finally {
      editingOrder = false;
    }
  }

  async function recordDailyActualSale(
    dateKey: string,
    garafonesSold: number,
    amountPaid: number
  ) {
    const dailyRef = doc(db, 'stats', 'predicciones_diarias');
    const snap = await getDoc(dailyRef);
    const rawDays = snap.exists()
      ? ((snap.data()?.days || {}) as Record<string, Record<string, any>>)
      : {};
    const existingDay = rawDays[dateKey] || {};

    await setDoc(
      dailyRef,
      {
        days: {
          [dateKey]: {
            ...existingDay,
            dateKey,
            actualGarrafones: (Number(existingDay.actualGarrafones) || 0) + garafonesSold,
            actualCollected: (Number(existingDay.actualCollected) || 0) + amountPaid,
            updatedAt: dateKey
          }
        }
      },
      { merge: true }
    );
  }

  async function updateSalesAndAccounting(
    garafonesSold: number,
    kmDelta: number,
    settlement: OrderPaymentSettlement,
    saleDateKey = getTodayDateKey()
  ) {
    const safeSold = Math.max(0, Number(garafonesSold) || 0);
    const safeKm = Math.max(0, Number(kmDelta) || 0);
    const safePaid = Math.max(0, Number(settlement.montoPagado) || 0);
    const safeSaldoGenerado = Number(settlement.saldoGenerado) || 0;
    const now = new Date();
    const curWeek = getWeekMondayKey(now);
    const prevWeek = getPrevWeekMondayKey(now);
    const curMonth = getMonthKey(now);
    const prevMonth = getPrevMonthKey(now);
    const curYear = getYearKey(now);
    const prevYear = getPrevYearKey(now);

    const statsRef = doc(db, 'stats', 'ventas');
    const snap = await getDoc(statsRef);
    const data = snap.exists() ? snap.data() : {};

    let semanaActual = Number(data.semanaActual) || 0;
    let semanaAnterior = Number(data.semanaAnterior) || 0;
    let kmSemanaActual = Number(data.kmSemanaActual) || 0;
    let kmSemanaAnterior = Number(data.kmSemanaAnterior) || 0;
    let cobradoSemanaActual = Number(data.cobradoSemanaActual) || 0;
    const savedWeek = data.weekKey || '';

    if (savedWeek === curWeek) {
      semanaActual += safeSold;
      kmSemanaActual += safeKm;
      cobradoSemanaActual += safePaid;
    } else if (savedWeek === prevWeek) {
      semanaAnterior = semanaActual;
      semanaActual = safeSold;
      kmSemanaAnterior = kmSemanaActual;
      kmSemanaActual = safeKm;
      cobradoSemanaActual = safePaid;
    } else {
      semanaAnterior = 0;
      semanaActual = safeSold;
      kmSemanaAnterior = 0;
      kmSemanaActual = safeKm;
      cobradoSemanaActual = safePaid;
    }

    let mesActual = Number(data.mesActual) || 0;
    let mesAnterior = Number(data.mesAnterior) || 0;
    let kmMesActual = Number(data.kmMesActual) || 0;
    let kmMesAnterior = Number(data.kmMesAnterior) || 0;
    let cobradoMesActual = Number(data.cobradoMesActual) || 0;
    const savedMonth = data.monthKey || '';

    if (savedMonth === curMonth) {
      mesActual += safeSold;
      kmMesActual += safeKm;
      cobradoMesActual += safePaid;
    } else if (savedMonth === prevMonth) {
      mesAnterior = mesActual;
      mesActual = safeSold;
      kmMesAnterior = kmMesActual;
      kmMesActual = safeKm;
      cobradoMesActual = safePaid;
    } else {
      mesAnterior = 0;
      mesActual = safeSold;
      kmMesAnterior = 0;
      kmMesActual = safeKm;
      cobradoMesActual = safePaid;
    }

    let anioActual = Number(data.anioActual) || 0;
    let anioAnterior = Number(data.anioAnterior) || 0;
    let kmAnioActual = Number(data.kmAnioActual) || 0;
    let kmAnioAnterior = Number(data.kmAnioAnterior) || 0;
    let cobradoAnioActual = Number(data.cobradoAnioActual) || 0;
    const savedYear = data.yearKey || '';

    if (savedYear === curYear) {
      anioActual += safeSold;
      kmAnioActual += safeKm;
      cobradoAnioActual += safePaid;
    } else if (savedYear === prevYear) {
      anioAnterior = anioActual;
      anioActual = safeSold;
      kmAnioAnterior = kmAnioActual;
      kmAnioActual = safeKm;
      cobradoAnioActual = safePaid;
    } else {
      anioAnterior = 0;
      anioActual = safeSold;
      kmAnioAnterior = 0;
      kmAnioActual = safeKm;
      cobradoAnioActual = safePaid;
    }

    const [maintSnap, costsSnap, reportSnap] = await Promise.all([
      getDoc(doc(db, 'config', 'maintenance')),
      getDoc(doc(db, 'config', 'costs')),
      getDoc(doc(db, 'stats', 'reportes'))
    ]);

    const currentMaint: MaintenanceState = maintSnap.exists()
      ? { ...DEFAULT_MAINTENANCE_STATE, ...(maintSnap.data() as Partial<MaintenanceState>) }
      : { ...DEFAULT_MAINTENANCE_STATE };

    const currentCostCfg: CostConfig = costsSnap.exists()
      ? { ...DEFAULT_COST_CONFIG, ...(costsSnap.data() as Partial<CostConfig>) }
      : { ...DEFAULT_COST_CONFIG };

    const currentReport: AccountingReportDoc = reportSnap.exists()
      ? {
          months: (reportSnap.data() as Partial<AccountingReportDoc>).months || {},
          osmosisDatesAllTime:
            (reportSnap.data() as Partial<AccountingReportDoc>).osmosisDatesAllTime || [],
          totalFiltrosAllTime:
            Number((reportSnap.data() as Partial<AccountingReportDoc>).totalFiltrosAllTime) || 0
        }
      : { months: {}, osmosisDatesAllTime: [], totalFiltrosAllTime: 0 };

    const updatedMaint: MaintenanceState = {
      ...currentMaint,
      garrafonesDesdeFiltros: (Number(currentMaint.garrafonesDesdeFiltros) || 0) + safeSold,
      garrafonesDesdeMembrana: (Number(currentMaint.garrafonesDesdeMembrana) || 0) + safeSold
    };

    const monthsMap = { ...(currentReport.months || {}) };
    const prevMonthLedger = construirInformeMensual(curMonth, monthsMap[curMonth], currentCostCfg);
    const updatedMonthLedger = construirInformeMensual(
      curMonth,
      {
        ...prevMonthLedger,
        garrafonesVendidos: prevMonthLedger.garrafonesVendidos + safeSold,
        kmRecorridos: prevMonthLedger.kmRecorridos + safeKm
      },
      currentCostCfg
    );
    monthsMap[curMonth] = {
      ...updatedMonthLedger,
      cobradoReal: (Number(prevMonthLedger.cobradoReal) || 0) + safePaid,
      saldoGeneradoMes: (Number(prevMonthLedger.saldoGeneradoMes) || 0) + safeSaldoGenerado
    };

    await Promise.all([
      setDoc(
        statsRef,
        {
          semanaActual,
          semanaAnterior,
          weekKey: curWeek,
          mesActual,
          mesAnterior,
          monthKey: curMonth,
          anioActual,
          anioAnterior,
          yearKey: curYear,
          kmSemanaActual,
          kmSemanaAnterior,
          kmMesActual,
          kmMesAnterior,
          kmAnioActual,
          kmAnioAnterior,
          cobradoSemanaActual,
          cobradoMesActual,
          cobradoAnioActual
        },
        { merge: true }
      ),
      setDoc(
        doc(db, 'config', 'maintenance'),
        {
          garrafonesDesdeFiltros: updatedMaint.garrafonesDesdeFiltros,
          garrafonesDesdeMembrana: updatedMaint.garrafonesDesdeMembrana
        },
        { merge: true }
      ),
      setDoc(
        doc(db, 'stats', 'reportes'),
        {
          months: monthsMap,
          osmosisDatesAllTime: currentReport.osmosisDatesAllTime,
          totalFiltrosAllTime: currentReport.totalFiltrosAllTime
        },
        { merge: true }
      ),
      recordDailyActualSale(saleDateKey, safeSold, safePaid)
    ]);
  }

  function handleSelectClientChange() {
    const client = clients.find(c => c.id === selectedClientId);
    if (!client) return;
    customGarafones = Number(client.defaultGarafones) || 2;
  }

  async function handleCreateOrder(e: Event) {
    e.preventDefault();
    if (!selectedClientId || creatingOrder) return;

    const client = clients.find(c => c.id === selectedClientId);
    if (!client) return;

    creatingOrder = true;
    try {
      const todayKey = getTodayDateKey();
      const scheduledFor = /^\d{4}-\d{2}-\d{2}$/.test(orderScheduledDate)
        ? orderScheduledDate
        : todayKey;
      const isFutureOrder = scheduledFor > todayKey;

      const orderRef = doc(db, 'orders', client.id);
      const existingSnap = await getDoc(orderRef);

      if (existingSnap.exists() && existingSnap.data()?.status === 'pendiente') {
        const prevData = existingSnap.data();
        const prevQty = Number(prevData?.garafones) || 0;
        const prevDate = prevData?.scheduledFor || todayKey;
        const newQty = Number(customGarafones) || 1;
        const ok = confirm(
          `⚠️ ${client.name} ya tiene un pedido pendiente en la ruta por ${prevQty} garrafón(es) (programado: ${prevDate}).\n\nPresiona "Aceptar" para actualizarlo a ${newQty} garrafón(es) para ${scheduledFor} o "Cancelar" para dejar el que ya estaba.`
        );
        if (!ok) {
          showNewOrderModal = false;
          selectedClientId = '';
          customGarafones = 2;
          orderScheduledDate = todayKey;
          await fetchData();
          return;
        }
      }

      const precioUnitario = obtenerPrecioCliente(client, costConfig);

      await setDoc(orderRef, {
        clientId: client.id,
        clientName: client.name,
        clientPhone: client.phone || '',
        address: client.address || 'Sin dirección',
        mapLink: client.mapLink || '',
        garafones: Number(customGarafones) || 1,
        clientPrecioGarrafon: precioUnitario,
        clientSaldoCuenta: Number(client.saldoCuenta) || 0,
        scheduledFor,
        isFutureOrder,
        status: 'pendiente',
        createdAt: serverTimestamp()
      });

      showNewOrderModal = false;
      selectedClientId = '';
      customGarafones = 2;
      orderScheduledDate = todayKey;
      await fetchData();
    } catch (error: any) {
      console.error('Error al crear pedido:', error);
      alert(
        `No se pudo registrar el pedido (${error?.code || error?.message || 'error de red'}). Revisa tu conexión e intenta de nuevo.`
      );
    } finally {
      creatingOrder = false;
    }
  }

  function getOrderPhone(order: Order): string {
    if (order.clientPhone) return order.clientPhone;
    const found = clients.find(c => c.id === order.clientId);
    return found?.phone || '';
  }

  function getClientCoords(order: Order): { lat: number; lng: number } | null {
    const found = clients.find(c => c.id === order.clientId);
    if (found && typeof found.lat === 'number' && typeof found.lng === 'number') {
      return { lat: found.lat, lng: found.lng };
    }
    return null;
  }

  function manhattanKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
    const cosLat = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
    const dLatKm = Math.abs(a.lat - b.lat) * 111.32;
    const dLngKm = Math.abs(a.lng - b.lng) * 111.32 * cosLat;
    return dLatKm + dLngKm;
  }

  function calcClosedLoopKm(stops: { order: Order; coords: { lat: number; lng: number } }[]): number {
    if (stops.length === 0) return 0;
    let total = manhattanKm(BASE_COORDS, stops[0].coords);
    for (let i = 0; i < stops.length - 1; i++) {
      total += manhattanKm(stops[i].coords, stops[i + 1].coords);
    }
    total += manhattanKm(stops[stops.length - 1].coords, BASE_COORDS);
    return total;
  }

  function getOptimalRouteOrders(list: Order[]): Order[] {
    const withCoords: { order: Order; coords: { lat: number; lng: number } }[] = [];
    const withoutCoords: Order[] = [];

    for (const o of list) {
      const c = getClientCoords(o);
      if (c) {
        withCoords.push({ order: o, coords: c });
      } else {
        withoutCoords.push(o);
      }
    }

    let route: { order: Order; coords: { lat: number; lng: number } }[] = [];
    let currentPos = BASE_COORDS;
    const remaining = [...withCoords];

    while (remaining.length > 0) {
      let bestIdx = 0;
      let bestDist = manhattanKm(currentPos, remaining[0].coords);

      for (let i = 1; i < remaining.length; i++) {
        const d = manhattanKm(currentPos, remaining[i].coords);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }

      const [picked] = remaining.splice(bestIdx, 1);
      route.push(picked);
      currentPos = picked.coords;
    }

    if (route.length >= 3) {
      let improved = true;
      let bestKm = calcClosedLoopKm(route);

      while (improved) {
        improved = false;
        for (let i = 0; i < route.length - 1; i++) {
          for (let j = i + 1; j < route.length; j++) {
            const candidate = [
              ...route.slice(0, i),
              ...route.slice(i, j + 1).reverse(),
              ...route.slice(j + 1)
            ];
            const candidateKm = calcClosedLoopKm(candidate);
            if (candidateKm + 0.001 < bestKm) {
              route = candidate;
              bestKm = candidateKm;
              improved = true;
            }
          }
        }
      }
    }

    return [...route.map(r => r.order), ...withoutCoords];
  }

  function openOptimalRoute() {
    const routeStops = orderedTodayOrders
      .map(o => ({ order: o, coords: getClientCoords(o) }))
      .filter((item): item is { order: Order; coords: { lat: number; lng: number } } => item.coords !== null)
      .slice(0, 9);

    if (routeStops.length === 0) return;

    const baseStr = `${BASE_COORDS.lat},${BASE_COORDS.lng}`;
    const waypointsStr = routeStops.map(s => `${s.coords.lat},${s.coords.lng}`).join('|');

    const url = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(baseStr)}&destination=${encodeURIComponent(baseStr)}&waypoints=${encodeURIComponent(waypointsStr)}&travelmode=driving`;

    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function openDeliverModal(order: Order) {
    if (delivering || editingOrder) return;
    orderToDeliver = order;
    const qty = Number(order.garafones) || 0;
    emptyReturned = qty;
    brokenReturned = 0;
    deliverUnitPrice = getOrderUnitPrice(order);
    amountReceived = Number((qty * deliverUnitPrice).toFixed(2));
    applyChangeAsCredit = false;
    showDeliverModal = true;
  }

  let activeSettlement = $derived.by<OrderPaymentSettlement | null>(() => {
    if (!orderToDeliver) return null;
    return calcularLiquidacionEntrega({
      garrafones: Number(orderToDeliver.garafones) || 0,
      precioUnitario: Number(deliverUnitPrice) || 0,
      montoRecibido: Number(amountReceived) || 0,
      saldoActualCliente: getOrderClientBalance(orderToDeliver),
      aplicarCambioASaldo: applyChangeAsCredit
    });
  });

  function setPaymentPreset(mode: 'full' | 'unpaid' | 'half') {
    if (!orderToDeliver) return;
    const total = (Number(orderToDeliver.garafones) || 0) * (Number(deliverUnitPrice) || 0);
    applyChangeAsCredit = false;
    if (mode === 'full') {
      amountReceived = Number(total.toFixed(2));
    } else if (mode === 'unpaid') {
      amountReceived = 0;
    } else {
      amountReceived = Number((total / 2).toFixed(2));
    }
  }

  async function confirmDelivery(e: Event) {
    e.preventDefault();
    if (!orderToDeliver || !activeSettlement || delivering) return;

    delivering = true;
    const currentOrder = orderToDeliver;
    const settlement = activeSettlement;
    const soldQty = Number(currentOrder.garafones) || 0;
    const goodQty = Number(emptyReturned) || 0;
    const brokenQty = Number(brokenReturned) || 0;
    const kmPerStop = stopsWithCoordsCount > 0 ? routeStats.km / stopsWithCoordsCount : 0;

    try {
      const todayStr = getTodayDateKey();

      await updateSalesAndAccounting(soldQty, kmPerStop, settlement, todayStr);

      const clientRef = doc(db, 'clients', currentOrder.clientId);
      const client = clients.find(c => c.id === currentOrder.clientId);

      if (client) {
        let currentHistory = Array.isArray(client.history) ? [...client.history] : [];
        currentHistory = [todayStr, ...currentHistory].slice(0, 5);

        let newFrecuencia = Number(client.frecuenciaDias) || 4;
        if (currentHistory.length >= 2) {
          let totalDaysDiff = 0;
          for (let i = 0; i < currentHistory.length - 1; i++) {
            const dateRecent = new Date(currentHistory[i] + 'T00:00:00');
            const dateOlder = new Date(currentHistory[i + 1] + 'T00:00:00');
            const diffTime = Math.abs(dateRecent.getTime() - dateOlder.getTime());
            const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
            totalDaysDiff += diffDays;
          }
          const avgDays = Math.round(totalDaysDiff / (currentHistory.length - 1));
          if (avgDays > 0) newFrecuencia = avgDays;
        }

        let currentGarafonesHistory = Array.isArray(client.garrafonesHistory)
          ? [...client.garrafonesHistory]
          : [];
        currentGarafonesHistory = [soldQty, ...currentGarafonesHistory].slice(0, 5);
        const totalGarafonesSum = currentGarafonesHistory.reduce(
          (acc, qty) => acc + (Number(qty) || 0),
          0
        );
        const avgGarafones = Math.round(totalGarafonesSum / currentGarafonesHistory.length);
        const newDefaultGarafones =
          avgGarafones > 0 ? avgGarafones : Number(client.defaultGarafones) || 2;

        const totalDevueltosEfectivos = goodQty + brokenQty;
        const currentPrestados = Number(client.prestados) || 0;
        const currentRotos = Number(client.rotos) || 0;

        const diferenciaEnvases = soldQty - totalDevueltosEfectivos;
        const nuevosPrestados = Math.max(0, currentPrestados + diferenciaEnvases);
        const nuevosRotos = currentRotos + brokenQty;

        const currentEntregasConSaldo = Number(client.entregasConSaldo) || 0;
        const nextEntregasConSaldo =
          settlement.nuevoSaldoCliente !== 0
            ? Math.max(1, currentEntregasConSaldo + (settlement.saldoGenerado !== 0 ? 1 : 0))
            : 0;

        await updateDoc(clientRef, {
          lastDelivery: todayStr,
          history: currentHistory,
          frecuenciaDias: newFrecuencia,
          defaultGarafones: newDefaultGarafones,
          garrafonesHistory: currentGarafonesHistory,
          prestados: nuevosPrestados,
          rotos: nuevosRotos,
          precioGarrafon: deliverUnitPrice,
          saldoCuenta: settlement.nuevoSaldoCliente,
          entregasConSaldo: nextEntregasConSaldo,
          ultimaActualizacionSaldo: todayStr
        });
      }

      await deleteDoc(doc(db, 'orders', currentOrder.id));

      showDeliverModal = false;
      orderToDeliver = null;
      await fetchData();
    } catch (error: any) {
      console.error('Error al confirmar entrega:', error);
      alert(
        `No se pudo completar la entrega (${error?.code || error?.message || 'error de red'}). Revisa tu conexión e intenta de nuevo.`
      );
    } finally {
      delivering = false;
    }
  }

  let todayKey = $derived(getTodayDateKey());
  let pendingOrders = $derived(orders.filter(o => o.status === 'pendiente'));
  let availableClientsForOrder = $derived(
    clients.filter(c => !pendingOrders.some(o => o.clientId === c.id))
  );

  let todayPendingOrders = $derived(
    pendingOrders.filter(o => !isFutureScheduledOrder(o, todayKey))
  );
  let futurePendingOrders = $derived(
    pendingOrders
      .filter(o => isFutureScheduledOrder(o, todayKey))
      .sort((a, b) => getOrderScheduledKey(a).localeCompare(getOrderScheduledKey(b)))
  );

  let orderedTodayOrders = $derived(getOptimalRouteOrders(todayPendingOrders));
  let stopsWithCoordsCount = $derived(
    orderedTodayOrders.filter(o => getClientCoords(o) !== null).length
  );

  let routeStats = $derived.by(() => {
    const stops = orderedTodayOrders
      .map(o => ({ order: o, coords: getClientCoords(o) }))
      .filter(
        (item): item is { order: Order; coords: { lat: number; lng: number } } =>
          item.coords !== null
      );

    if (stops.length === 0) {
      return { km: 0, minutes: 0 };
    }

    const km = calcClosedLoopKm(stops);
    const drivingMinutes = (km / 22) * 60;
    const stopMinutes = stops.length * 3;
    const minutes = Math.max(1, Math.round(drivingMinutes + stopMinutes));

    return {
      km: Number(km.toFixed(1)),
      minutes
    };
  });

  let loadSummary = $derived.by(() => {
    let total = 0;
    let bonitos = 0;
    let feos = 0;

    for (const order of orderedTodayOrders) {
      const qty = Number(order.garafones) || 0;
      const client = clients.find(c => c.id === order.clientId);
      const isFeo = (client?.rotos || 0) > 2;

      total += qty;
      if (isFeo) {
        feos += qty;
      } else {
        bonitos += qty;
      }
    }

    return { total, bonitos, feos };
  });
</script>

<div class="space-y-6">
  <!-- Barra Centrada Arriba de los Pedidos de Hoy: Ruta Óptima, Resumen y Carga del Carro -->
  {#if !loading && orderedTodayOrders.length > 0}
    <div class="bg-slate-800/80 border border-emerald-500/30 rounded-xl p-4 flex flex-col items-center justify-center gap-3 shadow-lg text-center">
      {#if stopsWithCoordsCount > 0}
        <button
          type="button"
          onclick={openOptimalRoute}
          class="bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 font-black px-6 py-2.5 rounded-xl text-sm transition-all shadow-lg shadow-emerald-950/60 flex items-center justify-center gap-2 cursor-pointer"
        >
          🌿🗺️ Ruta Óptima + Regreso ({Math.min(stopsWithCoordsCount, 9)})
        </button>
      {/if}

      <div class="flex flex-wrap items-center justify-center gap-2 text-xs">
        <span class="bg-slate-900 border border-slate-700 px-3 py-1.5 rounded-lg text-slate-200 font-bold">
          🛒 Subir al carro: <strong class="text-cyan-300 text-sm">{loadSummary.total}</strong> garrafones
        </span>
        <span class="bg-emerald-950/70 border border-emerald-700/60 px-3 py-1.5 rounded-lg text-emerald-300 font-semibold">
          ✨ Bonitos: <strong>{loadSummary.bonitos}</strong>
        </span>
        <span class="bg-amber-950/70 border border-amber-700/60 px-3 py-1.5 rounded-lg text-amber-300 font-semibold">
          ⚠️ Feos: <strong>{loadSummary.feos}</strong>
        </span>
        {#if stopsWithCoordsCount > 0}
          <span class="bg-slate-900 border border-emerald-800/60 px-3 py-1.5 rounded-lg text-emerald-300 font-semibold">
            📏 ~{routeStats.km} km (ida y vuelta)
          </span>
          <span class="bg-slate-900 border border-cyan-800/60 px-3 py-1.5 rounded-lg text-cyan-300 font-semibold">
            ⏱️ ~{routeStats.minutes} min est.
          </span>
        {/if}
      </div>
    </div>
  {/if}

  <!-- Lista de Tareas de Reparto: Hoy / Vencidos -->
  {#if loading}
    <div class="text-center py-12 text-slate-400 animate-pulse">Cargando ruta de entrega...</div>
  {:else if orderedTodayOrders.length === 0 && futurePendingOrders.length === 0}
    <div class="text-center py-16 bg-slate-800/30 rounded-2xl border border-slate-800 space-y-2">
      <div class="text-4xl">🎉</div>
      <p class="text-slate-200 font-bold text-base">¡No hay pedidos pendientes en la ruta!</p>
      <p class="text-xs text-slate-400">Todos los garrafones del día han sido entregados con éxito.</p>
    </div>
  {:else}
    <div class="space-y-3">
      <div class="flex items-center justify-between px-1">
        <h3 class="text-sm font-bold text-cyan-300">
          ⚡ Para entregar hoy / vencidos ({orderedTodayOrders.length})
        </h3>
      </div>

      {#if orderedTodayOrders.length === 0}
        <div class="text-center py-8 bg-slate-800/30 rounded-xl border border-slate-800 text-xs text-slate-400">
          No hay entregas urgentes para hoy. Revisa los pedidos programados abajo.
        </div>
      {:else}
        <div class="grid grid-cols-1 gap-4">
          {#each orderedTodayOrders as order}
            {@const phone = getOrderPhone(order)}
            {@const unitPrice = getOrderUnitPrice(order)}
            {@const estimatedTotal = (Number(order.garafones) || 0) * unitPrice}
            {@const balanceInfo = describirSaldoCuenta(getOrderClientBalance(order))}
            {@const schedKey = getOrderScheduledKey(order)}
            <div class="bg-slate-800/90 border-2 border-cyan-500/40 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 shadow-xl">
              <div class="space-y-1.5 flex-grow">
                <div class="flex flex-wrap items-center gap-2">
                  <h3 class="font-black text-lg text-slate-100">{order.clientName}</h3>
                  <span class="text-xs bg-cyan-950 px-3 py-1 rounded-full border border-cyan-700 text-cyan-300 font-bold">
                    💧 {order.garafones} Garrafón(es) · ${unitPrice} (${estimatedTotal.toFixed(0)})
                  </span>
                  <span class="text-xs px-2.5 py-1 rounded-full border font-bold {balanceInfo.estado === 'debe' ? 'bg-rose-950/70 text-rose-300 border-rose-800' : balanceInfo.estado === 'a_favor' ? 'bg-emerald-950/70 text-emerald-300 border-emerald-800' : 'bg-slate-900 text-slate-300 border-slate-700'}">
                    {balanceInfo.etiqueta}
                  </span>
                  {#if schedKey < todayKey}
                    <span class="text-[11px] bg-rose-950/80 text-rose-300 border border-rose-700/70 px-2.5 py-0.5 rounded-full font-bold">
                      🚨 Atrasado ({schedKey})
                    </span>
                  {/if}
                </div>
                
                <p class="text-xs text-slate-300 flex items-center gap-1">
                  📍 <strong class="text-slate-400">Dirección:</strong> {order.address}
                </p>

                <div class="flex flex-wrap items-center gap-2 mt-1">
                  {#if phone}
                    <a 
                      href="tel:{phone.replace(/\s+/g, '')}" 
                      class="inline-flex items-center gap-1.5 text-xs bg-slate-900 hover:bg-slate-950 text-emerald-400 px-3 py-1.5 rounded-lg border border-slate-700 font-medium transition-colors"
                    >
                      📞 Llamar: {phone}
                    </a>
                  {/if}

                  {#if order.mapLink}
                    <a 
                      href={order.mapLink} 
                      target="_blank" 
                      rel="noopener noreferrer" 
                      class="inline-flex items-center gap-1.5 text-xs bg-slate-900 hover:bg-slate-950 text-cyan-400 px-3 py-1.5 rounded-lg border border-slate-700 font-medium transition-colors"
                    >
                      🗺️ Abrir ruta exacta en Google Maps
                    </a>
                  {/if}
                </div>
              </div>

              <div class="w-full sm:w-auto flex flex-row sm:flex-col gap-2">
                <button
                  type="button"
                  onclick={() => openEditOrderModal(order)}
                  disabled={delivering || creatingOrder || editingOrder}
                  class="flex-1 sm:flex-initial bg-slate-900 hover:bg-slate-950 disabled:opacity-50 text-cyan-300 border border-cyan-700/70 font-bold px-4 py-2.5 rounded-xl transition-all text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  ✏️ Editar
                </button>
                <button 
                  type="button"
                  onclick={() => openDeliverModal(order)}
                  disabled={delivering || creatingOrder || editingOrder}
                  class="flex-[2] sm:flex-initial bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black px-6 py-3 rounded-xl transition-all shadow-lg text-sm flex items-center justify-center gap-2 cursor-pointer active:scale-95"
                >
                  ✅ Ya Entregué
                </button>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Sección Inferior: Pedidos Programados para Otro Día -->
    {#if futurePendingOrders.length > 0}
      <div class="space-y-3 pt-2 border-t border-slate-800">
        <div class="flex items-center justify-between px-1">
          <h3 class="text-sm font-bold text-amber-300">
            📅 Programados para otro día ({futurePendingOrders.length})
          </h3>
          <span class="text-[11px] text-amber-400/80">No entran en la carga de hoy</span>
        </div>

        <div class="grid grid-cols-1 gap-3">
          {#each futurePendingOrders as order}
            {@const phone = getOrderPhone(order)}
            {@const unitPrice = getOrderUnitPrice(order)}
            {@const estimatedTotal = (Number(order.garafones) || 0) * unitPrice}
            {@const balanceInfo = describirSaldoCuenta(getOrderClientBalance(order))}
            {@const schedKey = getOrderScheduledKey(order)}
            <div class="bg-amber-950/20 border-2 border-amber-500/40 rounded-xl p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 shadow-md">
              <div class="space-y-1.5 flex-grow">
                <div class="flex flex-wrap items-center gap-2">
                  <h3 class="font-bold text-base text-slate-100">{order.clientName}</h3>
                  <span class="text-xs bg-amber-950/90 px-3 py-1 rounded-full border border-amber-500/60 text-amber-200 font-black">
                    📅 {formatScheduledLabel(schedKey, todayKey)} · {schedKey}
                  </span>
                  <span class="text-xs bg-slate-900/90 px-2.5 py-1 rounded-full border border-slate-700 text-slate-200 font-semibold">
                    💧 {order.garafones} Garrafón(es) · ${estimatedTotal.toFixed(0)}
                  </span>
                  <span class="text-xs px-2.5 py-1 rounded-full border font-bold {balanceInfo.estado === 'debe' ? 'bg-rose-950/70 text-rose-300 border-rose-800' : balanceInfo.estado === 'a_favor' ? 'bg-emerald-950/70 text-emerald-300 border-emerald-800' : 'bg-slate-900 text-slate-300 border-slate-700'}">
                    {balanceInfo.etiqueta}
                  </span>
                </div>

                <p class="text-xs text-slate-300 flex items-center gap-1">
                  📍 <strong class="text-slate-400">Dirección:</strong> {order.address}
                </p>

                <div class="flex flex-wrap items-center gap-2 mt-1">
                  {#if phone}
                    <a 
                      href="tel:{phone.replace(/\s+/g, '')}" 
                      class="inline-flex items-center gap-1.5 text-xs bg-slate-900 hover:bg-slate-950 text-emerald-400 px-3 py-1.5 rounded-lg border border-slate-700 font-medium transition-colors"
                    >
                      📞 Llamar: {phone}
                    </a>
                  {/if}
                  {#if order.mapLink}
                    <a 
                      href={order.mapLink} 
                      target="_blank" 
                      rel="noopener noreferrer" 
                      class="inline-flex items-center gap-1.5 text-xs bg-slate-900 hover:bg-slate-950 text-amber-300 px-3 py-1.5 rounded-lg border border-slate-700 font-medium transition-colors"
                    >
                      🗺️ Ver ubicación
                    </a>
                  {/if}
                </div>
              </div>

              <div class="w-full sm:w-auto flex flex-row sm:flex-col gap-2">
                <button
                  type="button"
                  onclick={() => openEditOrderModal(order)}
                  disabled={delivering || creatingOrder || editingOrder}
                  class="flex-1 sm:flex-initial bg-slate-900 hover:bg-slate-950 disabled:opacity-50 text-amber-200 border border-amber-600/60 font-bold px-4 py-2 rounded-xl transition-all text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  ✏️ Editar
                </button>
                <button 
                  type="button"
                  onclick={() => openDeliverModal(order)}
                  disabled={delivering || creatingOrder || editingOrder}
                  class="flex-[2] sm:flex-initial bg-amber-600/90 hover:bg-amber-500 disabled:opacity-50 text-slate-950 font-bold px-5 py-2.5 rounded-xl transition-all shadow text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  ✅ Entregar Anticipado
                </button>
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  {/if}

  <!-- Modal para Editar Pedido Pendiente -->
  {#if showEditOrderModal && orderToEdit}
    {@const prevQty = Number(orderToEdit.garafones) || 0}
    {@const diffQty = (Number(editGarafones) || 0) - prevQty}
    {@const nextTotal = (Number(editGarafones) || 0) * (Number(editUnitPrice) || 0)}
    <div class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex justify-center items-center p-4 z-50">
      <div class="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
        <div class="flex justify-between items-center border-b border-slate-800 pb-3">
          <h3 class="text-lg font-bold text-cyan-300">✏️ Editar Pedido: {orderToEdit.clientName}</h3>
          <button
            type="button"
            disabled={editingOrder}
            onclick={() => { showEditOrderModal = false; orderToEdit = null; }}
            class="text-slate-400 hover:text-white disabled:opacity-50 font-bold text-lg cursor-pointer"
          >✕</button>
        </div>

        <form onsubmit={handleSaveOrderEdit} class="space-y-4 text-sm">
          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="text-xs text-slate-400">Cantidad de Garrafones</label>
              <span class="text-[11px] text-slate-400">
                Antes: <strong class="text-slate-200">{prevQty}</strong>
                {#if diffQty !== 0}
                  <span class={diffQty > 0 ? 'text-emerald-400 font-bold' : 'text-amber-300 font-bold'}>
                    ({diffQty > 0 ? `+${diffQty}` : diffQty})
                  </span>
                {/if}
              </span>
            </div>
            <input
              type="number"
              min="1"
              bind:value={editGarafones}
              required
              disabled={editingOrder}
              class="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 font-bold focus:border-cyan-400 focus:outline-none"
            />
            <div class="flex flex-wrap gap-1.5 mt-2">
              <button
                type="button"
                disabled={editingOrder || editGarafones <= 1}
                onclick={() => adjustEditGarafones(-1)}
                class="text-xs px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 border border-slate-700 cursor-pointer"
              >-1</button>
              <button
                type="button"
                disabled={editingOrder}
                onclick={() => adjustEditGarafones(1)}
                class="text-xs px-2.5 py-1 rounded-md bg-cyan-950/80 hover:bg-cyan-900 disabled:opacity-40 text-cyan-300 border border-cyan-700/60 font-semibold cursor-pointer"
              >+1</button>
              <button
                type="button"
                disabled={editingOrder}
                onclick={() => adjustEditGarafones(2)}
                class="text-xs px-2.5 py-1 rounded-md bg-cyan-950/80 hover:bg-cyan-900 disabled:opacity-40 text-cyan-300 border border-cyan-700/60 font-semibold cursor-pointer"
              >+2</button>
              <button
                type="button"
                disabled={editingOrder}
                onclick={() => adjustEditGarafones(6)}
                class="text-xs px-2.5 py-1 rounded-md bg-emerald-950/80 hover:bg-emerald-900 disabled:opacity-40 text-emerald-300 border border-emerald-700/60 font-semibold cursor-pointer"
              >+6</button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs text-slate-400 mb-1">Precio unitario ($)</label>
              <input
                type="number"
                min="0"
                step="0.5"
                bind:value={editUnitPrice}
                required
                disabled={editingOrder}
                class="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 font-bold focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label class="block text-xs text-slate-400 mb-1">Fecha Programada</label>
              <input
                type="date"
                bind:value={editScheduledDate}
                required
                disabled={editingOrder}
                class="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div class="flex flex-wrap gap-1.5">
            {#each [
              { label: 'Hoy', offset: 0 },
              { label: 'Mañana', offset: 1 },
              { label: '+3 días', offset: 3 },
              { label: '+7 días', offset: 7 }
            ] as preset}
              {@const presetDate = addDaysToDateKey(todayKey, preset.offset)}
              <button
                type="button"
                disabled={editingOrder}
                onclick={() => (editScheduledDate = presetDate)}
                class="text-[11px] px-2.5 py-1 rounded-md border transition-colors cursor-pointer {editScheduledDate === presetDate
                  ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/60 font-bold'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'}"
              >
                {preset.label}
              </button>
            {/each}
          </div>

          <div class="bg-slate-950/80 border border-slate-800 rounded-xl p-3 text-xs flex justify-between items-center">
            <span class="text-slate-300">Nuevo total estimado:</span>
            <strong class="text-emerald-300 text-sm">${nextTotal.toFixed(2)}</strong>
          </div>

          <div class="flex justify-end gap-3 pt-4 border-t border-slate-800">
            <button
              type="button"
              disabled={editingOrder}
              onclick={() => { showEditOrderModal = false; orderToEdit = null; }}
              class="px-4 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-300 rounded-lg font-medium cursor-pointer"
            >Cancelar</button>
            <button
              type="submit"
              disabled={editingOrder}
              class="px-5 py-2.5 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-black rounded-lg shadow-md cursor-pointer"
            >{editingOrder ? 'Guardando...' : 'Guardar Cambios'}</button>
          </div>
        </form>
      </div>
    </div>
  {/if}

  <!-- Modal de Doble Check: Buenos, Rotos y Cobro/Saldo -->
  {#if showDeliverModal && orderToDeliver && activeSettlement}
    {@const prevBalanceInfo = describirSaldoCuenta(getOrderClientBalance(orderToDeliver))}
    {@const nextBalanceInfo = describirSaldoCuenta(activeSettlement.nuevoSaldoCliente)}
    <div class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex justify-center items-center p-4 z-50">
      <div class="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div class="flex justify-between items-center border-b border-slate-800 pb-3">
          <h3 class="text-lg font-bold text-cyan-300">Confirmar Entrega: {orderToDeliver.clientName}</h3>
          <button
            type="button"
            disabled={delivering}
            onclick={() => { showDeliverModal = false; orderToDeliver = null; }}
            class="text-slate-400 hover:text-white disabled:opacity-50 font-bold text-lg cursor-pointer"
          >✕</button>
        </div>

        <div class="bg-slate-950/70 p-3 rounded-xl border border-slate-800 text-xs space-y-1 text-slate-300">
          <div class="flex justify-between">
            <span>📦 Garrafones entregados:</span>
            <strong class="text-cyan-300 text-sm">{orderToDeliver.garafones}</strong>
          </div>
          <div class="flex justify-between">
            <span>💵 Total del pedido:</span>
            <strong class="text-emerald-300 text-sm">${activeSettlement.totalPedido.toFixed(2)}</strong>
          </div>
          <div class="flex justify-between">
            <span>Saldo anterior:</span>
            <strong>{prevBalanceInfo.etiqueta}</strong>
          </div>
        </div>

        <form onsubmit={confirmDelivery} class="space-y-4 text-sm">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs text-slate-400 mb-1">Precio unitario ($)</label>
              <input
                type="number"
                min="0"
                step="0.5"
                bind:value={deliverUnitPrice}
                required
                disabled={delivering}
                class="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 font-bold focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <div>
              <label class="block text-xs text-slate-400 mb-1">Monto recibido ($)</label>
              <input
                type="number"
                min="0"
                step="0.5"
                bind:value={amountReceived}
                required
                disabled={delivering}
                class="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-emerald-300 font-bold focus:border-emerald-400 focus:outline-none"
              />
            </div>
          </div>

          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              onclick={() => setPaymentPreset('full')}
              class="text-xs px-3 py-1.5 rounded-lg bg-emerald-950/80 hover:bg-emerald-900 text-emerald-300 border border-emerald-700/60 font-semibold cursor-pointer"
            >Pagó completo</button>
            <button
              type="button"
              onclick={() => setPaymentPreset('half')}
              class="text-xs px-3 py-1.5 rounded-lg bg-amber-950/80 hover:bg-amber-900 text-amber-300 border border-amber-700/60 font-semibold cursor-pointer"
            >Pago parcial</button>
            <button
              type="button"
              onclick={() => setPaymentPreset('unpaid')}
              class="text-xs px-3 py-1.5 rounded-lg bg-rose-950/80 hover:bg-rose-900 text-rose-300 border border-rose-700/60 font-semibold cursor-pointer"
            >No pagó (fiado)</button>
          </div>

          {#if amountReceived > activeSettlement.totalPedido}
            <label class="flex items-center gap-2 bg-emerald-950/40 border border-emerald-800/60 rounded-lg p-2.5 text-xs text-emerald-200 cursor-pointer">
              <input
                type="checkbox"
                bind:checked={applyChangeAsCredit}
                disabled={delivering}
                class="rounded border-emerald-600"
              />
              <span>
                No tengo cambio: guardar <strong>${(amountReceived - activeSettlement.totalPedido).toFixed(2)}</strong> como saldo a favor del cliente
              </span>
            </label>
          {/if}

          <div class="bg-slate-950/80 border border-slate-800 rounded-xl p-3 text-xs space-y-1">
            <div class="flex justify-between text-slate-300">
              <span>Estado de este pedido:</span>
              <strong class="text-cyan-300 uppercase">{activeSettlement.estadoPago.replace('_', ' ')}</strong>
            </div>
            {#if activeSettlement.cambioEntregado > 0}
              <div class="flex justify-between text-emerald-300">
                <span>Cambio a devolver en mano:</span>
                <strong>${activeSettlement.cambioEntregado.toFixed(2)}</strong>
              </div>
            {/if}
            <div class="flex justify-between text-slate-200">
              <span>Nuevo saldo del cliente:</span>
              <strong>{nextBalanceInfo.etiqueta}</strong>
            </div>
          </div>

          <div>
            <label class="block text-xs text-slate-400 mb-1">Envases vacíos en <strong>buen estado</strong> devueltos</label>
            <input 
              type="number" 
              min="0" 
              bind:value={emptyReturned} 
              required 
              disabled={delivering}
              class="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 font-bold focus:border-cyan-400 focus:outline-none" 
            />
            <span class="text-[11px] text-slate-500 mt-0.5 block">Sugerido por defecto igual a los entregados.</span>
          </div>

          <div>
            <label class="block text-xs text-slate-400 mb-1">Envases devueltos que venían <strong>rotos / dañados</strong></label>
            <input 
              type="number" 
              min="0" 
              bind:value={brokenReturned} 
              required 
              disabled={delivering}
              class="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-amber-300 font-bold focus:border-amber-400 focus:outline-none" 
            />
            <span class="text-[11px] text-slate-500 mt-0.5 block">⚠️ Si alguno vino roto, ponlo aquí para registrarlo en su historial de rotos.</span>
          </div>

          <div class="flex justify-end gap-3 pt-4 border-t border-slate-800">
            <button
              type="button"
              disabled={delivering}
              onclick={() => { showDeliverModal = false; orderToDeliver = null; }}
              class="px-4 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-300 rounded-lg font-medium cursor-pointer"
            >Cancelar</button>
            <button
              type="submit"
              disabled={delivering}
              class="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold rounded-lg shadow-md cursor-pointer"
            >{delivering ? 'Guardando...' : 'Confirmar y Guardar'}</button>
          </div>
        </form>
      </div>
    </div>
  {/if}

  <!-- Modal para Agregar Pedido Rápido -->
  {#if showNewOrderModal}
    <div class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex justify-center items-center p-4 z-50">
      <div class="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
        <div class="flex justify-between items-center border-b border-slate-800 pb-3">
          <h3 class="text-lg font-bold text-cyan-300">Registrar Pedido en Ruta</h3>
          <button
            type="button"
            disabled={creatingOrder}
            onclick={() => showNewOrderModal = false}
            class="text-slate-400 hover:text-white disabled:opacity-50 font-bold text-lg cursor-pointer"
          >✕</button>
        </div>

        <form onsubmit={handleCreateOrder} class="space-y-4 text-sm">
          <div>
            <label class="block text-xs text-slate-400 mb-1">Seleccionar Cliente (sin pedido activo)</label>
            <select
              bind:value={selectedClientId}
              onchange={handleSelectClientChange}
              required
              disabled={creatingOrder || availableClientsForOrder.length === 0}
              class="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none"
            >
              <option value="" disabled>
                {availableClientsForOrder.length === 0
                  ? '-- Todos los clientes ya tienen pedido en ruta --'
                  : '-- Elige un cliente --'}
              </option>
              {#each availableClientsForOrder as client}
                <option value={client.id}>
                  {client.name} ({client.address || 'Sin dirección'})
                </option>
              {/each}
            </select>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs text-slate-400 mb-1">Cantidad de Garrafones</label>
              <input
                type="number"
                min="1"
                bind:value={customGarafones}
                required
                disabled={creatingOrder || availableClientsForOrder.length === 0}
                class="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label class="block text-xs text-slate-400 mb-1">Fecha Programada</label>
              <input
                type="date"
                bind:value={orderScheduledDate}
                required
                disabled={creatingOrder || availableClientsForOrder.length === 0}
                class="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div class="flex flex-wrap gap-1.5">
            {#each [
              { label: 'Hoy', offset: 0 },
              { label: 'Mañana', offset: 1 },
              { label: '+3 días', offset: 3 },
              { label: '+7 días', offset: 7 }
            ] as preset}
              {@const presetDate = addDaysToDateKey(todayKey, preset.offset)}
              <button
                type="button"
                disabled={creatingOrder}
                onclick={() => (orderScheduledDate = presetDate)}
                class="text-[11px] px-2.5 py-1 rounded-md border transition-colors cursor-pointer {orderScheduledDate === presetDate
                  ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/60 font-bold'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'}"
              >
                {preset.label}
              </button>
            {/each}
          </div>

          {#if orderScheduledDate && orderScheduledDate > todayKey}
            <p class="text-xs text-amber-300 bg-amber-950/40 border border-amber-800/60 rounded-lg px-3 py-2">
              📅 Quedará marcado como <strong>programado para {orderScheduledDate}</strong> (abajo en Ruta, sin afectar la carga de hoy).
            </p>
          {/if}

          <div class="flex justify-end gap-3 pt-4 border-t border-slate-800">
            <button
              type="button"
              disabled={creatingOrder}
              onclick={() => showNewOrderModal = false}
              class="px-4 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-300 rounded-lg font-medium cursor-pointer"
            >Cancelar</button>
            <button
              type="submit"
              disabled={creatingOrder || availableClientsForOrder.length === 0}
              class="px-5 py-2 bg-cyan-500 hover:bg-cyan-600 disabled:opacity-50 text-slate-950 font-bold rounded-lg shadow-md cursor-pointer"
            >{creatingOrder ? 'Añadiendo...' : 'Añadir a la Ruta'}</button>
          </div>
        </form>
      </div>
    </div>
  {/if}
</div>