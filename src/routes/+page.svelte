<script lang="ts">
  import { onMount } from 'svelte';
  import { db } from '$lib/firebase';
  import {
    collection,
    getDocs,
    getDoc,
    setDoc,
    doc,
    addDoc,
    serverTimestamp
  } from 'firebase/firestore';
  import { describirSaldoCuenta, obtenerPrecioCliente } from '$lib/utils/contabilidad';

  interface Client {
    id: string;
    name: string;
    phone: string;
    address: string;
    mapLink: string;
    lat?: number | null;
    lng?: number | null;
    defaultGarafones: number;
    prestados: number;
    rotos: number;
    frecuenciaDias: number;
    lastDelivery: string; // formato 'YYYY-MM-DD'
    history?: string[];
    precioGarrafon?: number;
    saldoCuenta?: number;
    entregasConSaldo?: number;
    ultimaActualizacionSaldo?: string;
    ultimaActualizacionEnvases?: string;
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
    scheduledFor?: string; // formato 'YYYY-MM-DD'
    isFutureOrder?: boolean;
    status: 'pendiente' | 'entregado';
    createdAt: any;
  }

  let clients = $state<Client[]>([]);
  let orders = $state<Order[]>([]);
  let loading = $state(true);
  let showModal = $state(false);
  let savingClient = $state(false);

  // Buscador, deudores, sugeridos y directorio general (plegados por defecto)
  let searchQuery = $state('');
  let showDebtors = $state(false);
  let showSuggested = $state(false);
  let showDirectory = $state(false);

  // Abonos / liquidaciones rápidos en Deudores
  let paymentInputs = $state<Record<string, string>>({});
  let settlingClientId = $state<string | null>(null);

  // Devoluciones rápidas de envases en Deudores
  let returnInputs = $state<Record<string, string>>({});
  let returningClientId = $state<string | null>(null);

  // Montar deuda desde tarjeta del buscador
  let showDebtModal = $state(false);
  let debtTargetClient = $state<Client | null>(null);
  let debtAmount = $state('');
  let mountingDebt = $state(false);

  // Estados para levantar pedido desde Buscador o Sugeridos
  let showNewOrderModal = $state(false);
  let selectedOrderClientId = $state('');
  let customOrderGarafones = $state(2);
  let orderScheduledDate = $state('');
  let creatingOrder = $state(false);

  let newClient = $state({
    name: '',
    phone: '',
    address: '',
    mapLink: '',
    coordsText: '',
    defaultGarafones: 2,
    precioGarrafon: 25,
    prestados: 0,
    rotos: 0,
    frecuenciaDias: 4,
    lastDelivery: ''
  });

  function roundMoney(value: number): number {
    return Math.round((Number(value) || 0) * 100) / 100;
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

  function normalizeText(text: string): string {
    return (text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  function getEffectiveLastDelivery(client: Client): string {
    if (client.lastDelivery) return client.lastDelivery;
    if (Array.isArray(client.history) && client.history.length > 0) {
      return client.history[0] || '';
    }
    return '';
  }

  function getEffectiveFrequency(client: Client): number {
    const freq = Number(client.frecuenciaDias);
    return Number.isFinite(freq) && freq > 0 ? freq : 4;
  }

  function getBalanceBadge(client: Client) {
    const info = describirSaldoCuenta(client.saldoCuenta);
    if (info.estado === 'debe') {
      return {
        text: `🔴 ${info.etiqueta}`,
        class: 'bg-rose-950/70 text-rose-300 border-rose-800'
      };
    }
    if (info.estado === 'a_favor') {
      return {
        text: `🟢 ${info.etiqueta}`,
        class: 'bg-emerald-950/70 text-emerald-300 border-emerald-800'
      };
    }
    return {
      text: `⚪ ${info.etiqueta}`,
      class: 'bg-slate-900/80 text-slate-300 border-slate-700'
    };
  }

  function extractCoords(input: string): { lat: number; lng: number } | null {
    if (!input) return null;
    const d3d4Match = input.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
    if (d3d4Match) {
      return { lat: parseFloat(d3d4Match[1]), lng: parseFloat(d3d4Match[2]) };
    }
    const pairMatch = input.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
    if (pairMatch) {
      return { lat: parseFloat(pairMatch[1]), lng: parseFloat(pairMatch[2]) };
    }
    return null;
  }

  function handleMapLinkInput() {
    const parsed = extractCoords(newClient.mapLink);
    if (parsed) {
      newClient.coordsText = `${parsed.lat}, ${parsed.lng}`;
    }
  }

  onMount(async () => {
    await fetchData();
  });

  async function fetchData() {
    try {
      loading = true;
      const [querySnapshot, orderSnap] = await Promise.all([
        getDocs(collection(db, 'clients')),
        getDocs(collection(db, 'orders'))
      ]);
      clients = querySnapshot.docs.map(d => ({
        id: d.id,
        ...d.data()
      })) as Client[];
      orders = orderSnap.docs.map(d => ({
        id: d.id,
        ...d.data()
      })) as Order[];
    } catch (error) {
      console.error('Error al cargar clientes:', error);
    } finally {
      loading = false;
    }
  }

  async function recordDailyCollectionPayment(dateKey: string, amountPaid: number) {
    const safePaid = Math.max(0, roundMoney(amountPaid));
    if (safePaid <= 0) return;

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
            actualGarrafones: Number(existingDay.actualGarrafones) || 0,
            actualCollected: roundMoney((Number(existingDay.actualCollected) || 0) + safePaid),
            updatedAt: dateKey
          }
        }
      },
      { merge: true }
    );
  }

  async function registerAccountPayment(client: Client, amountToPay: number) {
    const saldoActual = roundMoney(Number(client.saldoCuenta) || 0);
    if (saldoActual <= 0 || settlingClientId || returningClientId || mountingDebt) return;

    const monto = roundMoney(amountToPay);
    if (!Number.isFinite(monto) || monto <= 0) {
      alert('Ingresa un monto mayor a $0.');
      return;
    }

    const deudaActual = saldoActual;
    const msg = monto >= deudaActual
      ? `¿Marcar como pagado a ${client.name} ($${deudaActual.toFixed(2)})?`
      : `¿Abonar $${monto.toFixed(2)} a ${client.name}?`;
    if (!confirm(msg)) return;

    settlingClientId = client.id;
    try {
      const nextSaldo = roundMoney(saldoActual - monto);
      const todayKey = getTodayDateKey();

      await Promise.all([
        setDoc(
          doc(db, 'clients', client.id),
          { saldoCuenta: nextSaldo, ultimaActualizacionSaldo: todayKey },
          { merge: true }
        ),
        recordDailyCollectionPayment(todayKey, monto)
      ]);

      clients = clients.map(c =>
        c.id === client.id
          ? { ...c, saldoCuenta: nextSaldo, ultimaActualizacionSaldo: todayKey }
          : c
      );

      const nextInputs = { ...paymentInputs };
      delete nextInputs[client.id];
      paymentInputs = nextInputs;
    } catch (error: any) {
      console.error('Error al registrar pago:', error);
      alert(`No se pudo actualizar el saldo (${error?.code || error?.message || 'error'}).`);
    } finally {
      settlingClientId = null;
    }
  }

  async function registerContainerReturn(client: Client, amountToReturn: number) {
    const prestadosActuales = Math.max(0, Math.floor(Number(client.prestados) || 0));
    if (prestadosActuales <= 0 || returningClientId || settlingClientId || mountingDebt) return;

    const cantidad = Math.floor(Number(amountToReturn) || 0);
    if (!Number.isFinite(cantidad) || cantidad <= 0) {
      alert('Ingresa una cantidad de envases mayor a 0.');
      return;
    }

    if (cantidad > prestadosActuales) {
      alert(`Solo tiene ${prestadosActuales} envase(s) prestado(s).`);
      return;
    }

    const restantes = prestadosActuales - cantidad;
    const msg = cantidad === prestadosActuales
      ? `¿Registrar devolución de todos los envases (${prestadosActuales}) de ${client.name}?`
      : `¿Registrar devolución de ${cantidad} envase(s) de ${client.name}? (Quedarán ${restantes})`;
    if (!confirm(msg)) return;

    returningClientId = client.id;
    try {
      const nextPrestados = Math.max(0, prestadosActuales - cantidad);
      const todayKey = getTodayDateKey();

      await setDoc(
        doc(db, 'clients', client.id),
        { prestados: nextPrestados, ultimaActualizacionEnvases: todayKey },
        { merge: true }
      );

      clients = clients.map(c =>
        c.id === client.id
          ? { ...c, prestados: nextPrestados, ultimaActualizacionEnvases: todayKey }
          : c
      );

      const nextInputs = { ...returnInputs };
      delete nextInputs[client.id];
      returnInputs = nextInputs;
    } catch (error: any) {
      console.error('Error al registrar devolución de envases:', error);
      alert(`No se pudieron actualizar los envases (${error?.code || error?.message || 'error'}).`);
    } finally {
      returningClientId = null;
    }
  }

  function openDebtModal(client: Client) {
    if (mountingDebt || settlingClientId || returningClientId) return;
    debtTargetClient = client;
    debtAmount = '';
    showDebtModal = true;
  }

  async function handleMountDebt(e: Event) {
    e.preventDefault();
    if (!debtTargetClient || mountingDebt) return;

    const monto = roundMoney(Number(debtAmount));
    if (!Number.isFinite(monto) || monto <= 0) {
      alert('Ingresa un monto mayor a $0.');
      return;
    }

    mountingDebt = true;
    try {
      const client = debtTargetClient;
      const saldoActual = roundMoney(Number(client.saldoCuenta) || 0);
      const nextSaldo = roundMoney(saldoActual + monto);
      const todayKey = getTodayDateKey();

      await setDoc(
        doc(db, 'clients', client.id),
        { saldoCuenta: nextSaldo, ultimaActualizacionSaldo: todayKey },
        { merge: true }
      );

      clients = clients.map(c =>
        c.id === client.id
          ? { ...c, saldoCuenta: nextSaldo, ultimaActualizacionSaldo: todayKey }
          : c
      );

      showDebtModal = false;
      debtTargetClient = null;
      debtAmount = '';
    } catch (error: any) {
      console.error('Error al montar deuda:', error);
      alert(`No se pudo montar la deuda (${error?.code || error?.message || 'error'}).`);
    } finally {
      mountingDebt = false;
    }
  }

  async function handleAddClient(e: Event) {
    e.preventDefault();
    if (savingClient) return;

    savingClient = true;
    try {
      const parsedCoords = extractCoords(newClient.coordsText) || extractCoords(newClient.mapLink);
      const { coordsText, ...clientData } = newClient;
      const tarifaLibre = Number(clientData.precioGarrafon);
      const precioFinal = Number.isFinite(tarifaLibre) && tarifaLibre > 0 ? tarifaLibre : 25;

      await addDoc(collection(db, 'clients'), {
        ...clientData,
        name: clientData.name.trim(),
        phone: clientData.phone.trim(),
        address: clientData.address.trim(),
        mapLink: clientData.mapLink.trim(),
        defaultGarafones: Number(clientData.defaultGarafones) || 2,
        precioGarrafon: precioFinal,
        saldoCuenta: 0,
        entregasConSaldo: 0,
        prestados: Number(clientData.prestados) || 0,
        rotos: Number(clientData.rotos) || 0,
        frecuenciaDias: getEffectiveFrequency(clientData as Client),
        lat: parsedCoords ? parsedCoords.lat : null,
        lng: parsedCoords ? parsedCoords.lng : null,
        createdAt: serverTimestamp()
      });

      newClient = {
        name: '',
        phone: '',
        address: '',
        mapLink: '',
        coordsText: '',
        defaultGarafones: 2,
        precioGarrafon: 25,
        prestados: 0,
        rotos: 0,
        frecuenciaDias: 4,
        lastDelivery: ''
      };
      showModal = false;
      await fetchData();
    } catch (error: any) {
      console.error('Error al guardar cliente:', error);
      alert(`No se pudo guardar el cliente (${error?.code || error?.message || 'error de red'}). Revisa tu conexión e intenta de nuevo.`);
    } finally {
      savingClient = false;
    }
  }

  function openQuickOrderModal(client?: Client) {
    if (creatingOrder) return;
    orderScheduledDate = getTodayDateKey();
    if (client) {
      selectedOrderClientId = client.id;
      customOrderGarafones = Number(client.defaultGarafones) || 2;
    } else {
      selectedOrderClientId = '';
      customOrderGarafones = 2;
    }
    showNewOrderModal = true;
  }

  function handleSelectOrderClientChange() {
    const client = clients.find(c => c.id === selectedOrderClientId);
    if (!client) return;
    customOrderGarafones = Number(client.defaultGarafones) || 2;
  }

  async function handleCreateOrder(e: Event) {
    e.preventDefault();
    if (!selectedOrderClientId || creatingOrder) return;

    const client = clients.find(c => c.id === selectedOrderClientId);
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
        const newQty = Number(customOrderGarafones) || 1;
        const ok = confirm(
          `⚠️ ${client.name} ya tiene un pedido pendiente en la ruta por ${prevQty} garrafón(es) (programado: ${prevDate}).\n\nPresiona "Aceptar" para actualizarlo a ${newQty} garrafón(es) para ${scheduledFor} o "Cancelar" para dejar el que ya estaba.`
        );
        if (!ok) {
          showNewOrderModal = false;
          selectedOrderClientId = '';
          customOrderGarafones = 2;
          orderScheduledDate = todayKey;
          await fetchData();
          return;
        }
      }

      const precioUnitario = obtenerPrecioCliente(client);

      await setDoc(orderRef, {
        clientId: client.id,
        clientName: client.name,
        clientPhone: client.phone || '',
        address: client.address || 'Sin dirección',
        mapLink: client.mapLink || '',
        garafones: Number(customOrderGarafones) || 1,
        clientPrecioGarrafon: precioUnitario,
        clientSaldoCuenta: roundMoney(Number(client.saldoCuenta) || 0),
        scheduledFor,
        isFutureOrder,
        status: 'pendiente',
        createdAt: serverTimestamp()
      });

      showNewOrderModal = false;
      selectedOrderClientId = '';
      customOrderGarafones = 2;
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

  function getRemainingDays(client: Client): number | null {
    const lastDelivery = getEffectiveLastDelivery(client);
    if (!lastDelivery) return null;

    const lastDate = new Date(lastDelivery + 'T00:00:00');
    if (Number.isNaN(lastDate.getTime())) return null;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const diffTime = today.getTime() - lastDate.getTime();
    const passedDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
    const freq = getEffectiveFrequency(client);
    return freq - passedDays;
  }

  function getDeliveryStatus(client: Client) {
    const remainingDays = getRemainingDays(client);
    if (remainingDays === null) {
      return { text: '✨ Nuevo / Sin entregas', class: 'bg-cyan-950/60 text-cyan-300 border-cyan-800' };
    }

    if (remainingDays > 0) {
      return { text: `⏳ Quedan ${remainingDays} día(s)`, class: 'bg-slate-900 text-slate-300 border-slate-700' };
    } else if (remainingDays === 0) {
      return { text: '⚠️ ¡Toca agua hoy!', class: 'bg-amber-950/60 text-amber-300 border-amber-700' };
    } else {
      const overdue = Math.abs(remainingDays);
      return { text: `🚨 Vencido hace ${overdue} día(s)`, class: 'bg-rose-950/60 text-rose-300 border-rose-800 font-bold' };
    }
  }

  function needsWaterToday(client: Client): boolean {
    const remainingDays = getRemainingDays(client);
    if (remainingDays === null) return true;
    return remainingDays <= 0;
  }

  function formatWhatsAppPhone(rawPhone: string): string {
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('52')) {
      return digits;
    }
    if (digits.length === 13 && digits.startsWith('521')) {
      return `52${digits.slice(3)}`;
    }
    return `52${digits}`;
  }

  function openWhatsApp(client: Client) {
    const phoneWithCode = formatWhatsAppPhone(client.phone || '');
    const hour = new Date().getHours();
    let saludo = 'buenas noches';
    if (hour >= 5 && hour < 12) {
      saludo = 'buenos días';
    } else if (hour >= 12 && hour < 19) {
      saludo = 'buenas tardes';
    }

    const rawText = `Hola, ${saludo} ☺️. Solo quería preguntarle si va a necesitar agua el día de hoy? 💧`;
    const message = encodeURIComponent(rawText);
    window.open(`https://api.whatsapp.com/send?phone=${phoneWithCode}&text=${message}`, '_blank', 'noopener,noreferrer');
  }

  let pendingClientIds = $derived(
    new Set(orders.filter(o => o.status === 'pendiente').map(o => o.clientId))
  );

  let availableClientsForOrder = $derived(
    clients.filter(c => !pendingClientIds.has(c.id))
  );

  let debtorClients = $derived(
    clients
      .filter(
        c =>
          (Number(c.saldoCuenta) || 0) > 0 ||
          Math.max(0, Math.floor(Number(c.prestados) || 0)) > 0
      )
      .sort((a, b) => {
        const deudaDiff = (Number(b.saldoCuenta) || 0) - (Number(a.saldoCuenta) || 0);
        if (deudaDiff !== 0) return deudaDiff;
        return (
          Math.max(0, Math.floor(Number(b.prestados) || 0)) -
          Math.max(0, Math.floor(Number(a.prestados) || 0))
        );
      })
  );

  let moneyDebtorCount = $derived(
    clients.filter(c => (Number(c.saldoCuenta) || 0) > 0).length
  );

  let containerDebtorCount = $derived(
    clients.filter(c => Math.max(0, Math.floor(Number(c.prestados) || 0)) > 0).length
  );

  let suggestedClients = $derived(
    clients
      .filter(c => needsWaterToday(c))
      .sort((a, b) => {
        const remA = getRemainingDays(a);
        const remB = getRemainingDays(b);
        const scoreA = remA === null ? 1 : remA;
        const scoreB = remB === null ? 1 : remB;
        return scoreA - scoreB;
      })
  );

  let normalizedQuery = $derived(normalizeText(searchQuery));
  let isSearching = $derived(normalizedQuery.length > 0);

  let filteredClients = $derived.by(() => {
    if (!normalizedQuery) return [];
    return clients.filter(c => {
      const nameMatch = normalizeText(c.name).includes(normalizedQuery);
      const addressMatch = normalizeText(c.address).includes(normalizedQuery);
      return nameMatch || addressMatch;
    });
  });

  let selectedOrderClient = $derived(
    clients.find(c => c.id === selectedOrderClientId)
  );
</script>

<div class="space-y-6">
  <!-- Buscador Rápido + Resultados Inmediatos -->
  <div class="bg-slate-800/60 border border-slate-700 rounded-xl p-4 space-y-3">
    <div class="relative flex items-center">
      <span class="absolute left-3 text-slate-400 text-sm pointer-events-none">🔍</span>
      <input
        type="text"
        bind:value={searchQuery}
        placeholder="Buscar cliente por nombre o dirección..."
        class="w-full bg-slate-950 border border-slate-700 rounded-lg pl-9 pr-9 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
      />
      {#if searchQuery}
        <button
          type="button"
          onclick={() => (searchQuery = '')}
          title="Limpiar búsqueda"
          class="absolute right-2.5 text-slate-400 hover:text-white text-xs font-bold px-1.5 py-0.5 rounded bg-slate-800 cursor-pointer"
        >
          ✕
        </button>
      {/if}
    </div>

    {#if isSearching}
      <div class="flex items-center justify-between gap-2 px-1">
        <p class="text-xs text-cyan-300 font-semibold">
          Resultados de Búsqueda ({filteredClients.length} de {clients.length})
        </p>
        <button
          type="button"
          onclick={() => (searchQuery = '')}
          class="text-[11px] text-slate-400 hover:text-slate-200 underline cursor-pointer"
        >
          Cerrar resultados
        </button>
      </div>

      {#if loading}
        <div class="text-center py-6 text-slate-400 animate-pulse text-sm">Buscando clientes...</div>
      {:else if filteredClients.length === 0}
        <div class="text-center py-6 bg-slate-900/50 rounded-xl border border-slate-800">
          <p class="text-slate-400 text-sm">
            No se encontraron clientes con "{searchQuery}" en nombre o dirección.
          </p>
        </div>
      {:else}
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          {#each filteredClients as client}
            {@const status = getDeliveryStatus(client)}
            {@const balance = getBalanceBadge(client)}
            {@const tarifa = obtenerPrecioCliente(client)}
            {@const lastDelivery = getEffectiveLastDelivery(client)}
            {@const freq = getEffectiveFrequency(client)}
            {@const alreadyInRoute = pendingClientIds.has(client.id)}
            <div class="bg-slate-900/90 border border-cyan-500/40 rounded-xl p-4 space-y-3 shadow-md min-w-0">
              <div class="flex justify-between items-start gap-2">
                <div class="min-w-0">
                  <h3 class="font-bold text-base text-slate-100 break-words">{client.name}</h3>
                  <p class="text-xs text-cyan-400">📞 {client.phone || 'Sin teléfono'}</p>
                </div>
                <div class="text-right flex flex-col items-end gap-1.5 shrink-0">
                  <span class="text-xs bg-slate-950 px-2.5 py-1 rounded-md border border-slate-700 text-slate-300 font-semibold">
                    {Number(client.defaultGarafones) || 2} Garrafón(es) · ${tarifa}
                  </span>
                  <div class="flex items-center gap-1.5 flex-wrap justify-end">
                    <button
                      type="button"
                      onclick={() => openDebtModal(client)}
                      disabled={mountingDebt || settlingClientId === client.id || returningClientId === client.id}
                      class="bg-rose-950/80 hover:bg-rose-900 disabled:opacity-50 text-rose-200 border border-rose-700/60 text-[11px] font-bold px-2.5 py-1 rounded-md transition-colors cursor-pointer"
                    >
                      💳 Deuda
                    </button>
                    {#if alreadyInRoute}
                      <span class="text-[11px] bg-cyan-950/80 text-cyan-300 border border-cyan-700/60 px-2 py-1 rounded-md font-bold">
                        ✅ En ruta
                      </span>
                    {:else}
                      <button
                        type="button"
                        onclick={() => openQuickOrderModal(client)}
                        disabled={creatingOrder}
                        class="bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-[11px] font-bold px-2.5 py-1 rounded-md transition-colors cursor-pointer"
                      >
                        🚚 Pedido
                      </button>
                    {/if}
                    {#if client.phone}
                      <button
                        type="button"
                        onclick={() => openWhatsApp(client)}
                        class="bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold px-2.5 py-1 rounded-md transition-colors cursor-pointer"
                      >
                        💬
                      </button>
                    {/if}
                  </div>
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-lg border {status.class}">
                <span>Estado de consumo:</span>
                <strong class="font-bold text-right">{status.text}</strong>
              </div>

              <div class="flex items-center justify-between gap-2 text-xs px-3 py-1.5 rounded-lg border {balance.class}">
                <span>Cuenta:</span>
                <strong class="font-bold">{balance.text}</strong>
              </div>

              <div class="text-xs text-slate-300 space-y-1 bg-slate-950/60 p-2.5 rounded-lg border border-slate-800 break-words">
                <p><strong class="text-slate-400">Dirección:</strong> {client.address || 'No especificada'}</p>
                {#if client.mapLink}
                  <p>
                    <a href={client.mapLink} target="_blank" rel="noopener noreferrer" class="text-cyan-400 hover:underline inline-flex items-center gap-1 font-medium mt-1">
                      🗺️ Abrir ubicación en Google Maps
                    </a>
                  </p>
                {/if}
              </div>

              <div class="grid grid-cols-2 gap-2 text-xs pt-1">
                <div class="bg-slate-950/80 p-2 rounded border border-slate-800 text-center">
                  <span class="text-slate-400 block">Envases Prestados</span>
                  <strong class="text-cyan-300 text-sm">{Number(client.prestados) || 0}</strong>
                </div>
                <div class="bg-slate-950/80 p-2 rounded border border-slate-800 text-center">
                  <span class="text-slate-400 block">Envases Rotos</span>
                  <strong class="text-amber-400 text-sm">{Number(client.rotos) || 0}</strong>
                  <span class="text-[10px] block text-slate-500">
                    {(Number(client.rotos) || 0) > 2 ? '⚠️ Asignar garrafón desgastado' : '✨ Garrafón en buen estado'}
                  </span>
                </div>
              </div>

              <div class="text-[11px] text-slate-400 pt-1 flex justify-between items-center gap-2 border-t border-slate-800">
                <span>Última entrega: <strong class="text-slate-200">{lastDelivery || 'Ninguna'}</strong></span>
                <span>Frecuencia: <strong class="text-slate-200">{freq} días</strong></span>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  </div>

  <!-- Menú Desplegable: Deudores / Por Cobrar -->
  <div class="bg-rose-950/20 border border-rose-800/50 rounded-xl p-4 space-y-3">
    <button
      type="button"
      onclick={() => (showDebtors = !showDebtors)}
      class="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
    >
      <div class="flex flex-wrap items-center gap-2 min-w-0">
        <h3 class="font-bold text-rose-300 text-sm">
          Por Cobrar / Deudores ({debtorClients.length})
        </h3>
        <span class="text-[11px] text-slate-300 bg-slate-900/90 border border-slate-700 px-2 py-0.5 rounded-md">
          💵 {moneyDebtorCount} · 🫙 {containerDebtorCount}
        </span>
      </div>

      <span class="shrink-0 text-xs bg-slate-900 hover:bg-slate-950 text-rose-300 border border-rose-800/60 px-3 py-1.5 rounded-lg font-semibold">
        {showDebtors ? '▲ Ocultar' : '▼ Mostrar'}
      </span>
    </button>

    {#if showDebtors}
      {#if loading}
        <p class="text-xs text-slate-400 animate-pulse">Revisando saldos y envases...</p>
      {:else if debtorClients.length === 0}
        <p class="text-xs text-slate-400">No hay clientes con saldo o envases pendientes por cobrar.</p>
      {:else}
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          {#each debtorClients as client}
            {@const deudaActual = roundMoney(Number(client.saldoCuenta) || 0)}
            {@const prestadosActuales = Math.max(0, Math.floor(Number(client.prestados) || 0))}
            {@const isBusy = settlingClientId === client.id || returningClientId === client.id || mountingDebt}
            <div class="bg-slate-900/90 border border-rose-900/60 rounded-lg p-3 space-y-2.5 min-w-0">
              <div class="flex items-center justify-between gap-2">
                <h4 class="font-bold text-slate-100 text-sm truncate">{client.name}</h4>
                <div class="flex items-center gap-1.5 shrink-0">
                  {#if deudaActual > 0}
                    <span class="text-xs text-rose-300 font-bold">Debe ${deudaActual.toFixed(2)}</span>
                  {/if}
                  {#if prestadosActuales > 0}
                    <span class="text-[11px] text-cyan-300 font-bold bg-cyan-950/70 border border-cyan-800/60 px-2 py-0.5 rounded-md">
                      {prestadosActuales} env.
                    </span>
                  {/if}
                </div>
              </div>

              {#if deudaActual > 0}
                <div class="flex items-center gap-2">
                  <input
                    type="number"
                    min="0.5"
                    step="0.5"
                    placeholder="Abono $"
                    value={paymentInputs[client.id] ?? ''}
                    oninput={(e) => {
                      const target = e.currentTarget as HTMLInputElement;
                      paymentInputs = { ...paymentInputs, [client.id]: target.value };
                    }}
                    disabled={isBusy}
                    class="w-24 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isBusy}
                    onclick={() => registerAccountPayment(client, Number(paymentInputs[client.id]))}
                    class="bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs font-bold px-3 py-1.5 rounded-lg cursor-pointer"
                  >
                    Abonar
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onclick={() => registerAccountPayment(client, deudaActual)}
                    class="ml-auto bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold px-3 py-1.5 rounded-lg cursor-pointer"
                  >
                    Ya pagó
                  </button>
                </div>
              {/if}

              {#if prestadosActuales > 0}
                <div class="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                  <span class="text-xs text-cyan-300 font-semibold shrink-0">
                    🫙 Debe {prestadosActuales} envase(s)
                  </span>
                  <div class="flex items-center gap-1.5">
                    <input
                      type="number"
                      min="1"
                      max={prestadosActuales}
                      step="1"
                      placeholder="Cant."
                      value={returnInputs[client.id] ?? ''}
                      oninput={(e) => {
                        const target = e.currentTarget as HTMLInputElement;
                        returnInputs = { ...returnInputs, [client.id]: target.value };
                      }}
                      disabled={isBusy}
                      class="w-16 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onclick={() => registerContainerReturn(client, Number(returnInputs[client.id]))}
                      class="bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs font-bold px-2.5 py-1 rounded-lg cursor-pointer"
                    >
                      Devolver
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onclick={() => registerContainerReturn(client, prestadosActuales)}
                      class="bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-slate-100 text-xs font-bold px-2.5 py-1 rounded-lg cursor-pointer"
                    >
                      Todos
                    </button>
                  </div>
                </div>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  </div>

  <!-- Menú Desplegable: Clientes Sugeridos a Contactar Hoy -->
  <div class="bg-cyan-950/30 border border-cyan-800/50 rounded-xl p-4 space-y-3">
    <button
      type="button"
      onclick={() => (showSuggested = !showSuggested)}
      class="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
    >
      <div class="flex items-center gap-2 min-w-0">
        <h3 class="font-bold text-cyan-300 text-sm">
          🔔 Clientes Sugeridos a Contactar Hoy ({suggestedClients.length})
        </h3>
      </div>

      <span class="shrink-0 text-xs bg-slate-900 hover:bg-slate-950 text-cyan-300 border border-cyan-700/60 px-3 py-1.5 rounded-lg font-semibold">
        {showSuggested ? '▲ Ocultar' : '▼ Mostrar'}
      </span>
    </button>

    {#if showSuggested}
      {#if loading}
        <p class="text-xs text-slate-400 animate-pulse">Calculando frecuencias...</p>
      {:else if suggestedClients.length === 0}
        <p class="text-xs text-slate-400">No hay clientes pendientes de contacto por frecuencia el día de hoy. ¡Todo en orden!</p>
      {:else}
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          {#each suggestedClients as client}
            {@const lastDelivery = getEffectiveLastDelivery(client)}
            {@const status = getDeliveryStatus(client)}
            {@const balance = getBalanceBadge(client)}
            {@const tarifa = obtenerPrecioCliente(client)}
            {@const alreadyInRoute = pendingClientIds.has(client.id)}
            <div class="bg-slate-900/90 border border-cyan-900/60 rounded-lg p-3 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 shadow-sm min-w-0">
              <div class="min-w-0 space-y-1.5">
                <h4 class="font-bold text-slate-100 text-sm truncate">{client.name}</h4>
                <p class="text-[11px] text-slate-400">Última entrega: {lastDelivery || 'Ninguna'} ({Number(client.defaultGarafones) || 2} garrafones · ${tarifa})</p>
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="inline-block text-[11px] px-2.5 py-0.5 rounded-md border {status.class}">
                    {status.text}
                  </span>
                  <span class="inline-block text-[11px] px-2.5 py-0.5 rounded-md border {balance.class}">
                    {balance.text}
                  </span>
                </div>
              </div>

              <div class="w-full sm:w-auto flex items-center justify-end gap-2 shrink-0">
                {#if alreadyInRoute}
                  <span class="text-[11px] bg-cyan-950/80 text-cyan-300 border border-cyan-700/60 px-2.5 py-1.5 rounded-lg font-bold">
                    ✅ En ruta
                  </span>
                {:else}
                  <button
                    type="button"
                    onclick={() => openQuickOrderModal(client)}
                    disabled={creatingOrder}
                    class="bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs font-bold px-3 py-2 rounded-lg transition-colors flex items-center gap-1 shadow cursor-pointer"
                  >
                    🚚 Pedido
                  </button>
                {/if}

                {#if client.phone}
                  <button 
                    type="button"
                    onclick={() => openWhatsApp(client)}
                    class="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 shadow cursor-pointer"
                  >
                    💬 Contactar
                  </button>
                {:else}
                  <span class="text-[10px] text-slate-500 italic">Sin teléfono</span>
                {/if}
              </div>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  </div>

  <!-- Listado General de Clientes (Contraído por defecto, sin contador total) -->
  <div class="bg-slate-800/40 border border-slate-700/80 rounded-xl p-4 space-y-3">
    <button
      type="button"
      onclick={() => (showDirectory = !showDirectory)}
      class="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
    >
      <div class="flex items-center gap-2 min-w-0">
        <h3 class="font-bold text-slate-200 text-sm">
          Directorio General de Clientes
        </h3>
      </div>

      <span class="shrink-0 text-xs bg-slate-900 hover:bg-slate-950 text-cyan-300 border border-slate-700 px-3 py-1.5 rounded-lg font-semibold">
        {showDirectory ? '▲ Ocultar' : '▼ Mostrar'}
      </span>
    </button>

    {#if showDirectory}
      {#if loading}
        <div class="text-center py-8 text-slate-400 animate-pulse text-sm">Cargando base de datos de clientes...</div>
      {:else if clients.length === 0}
        <div class="text-center py-8 bg-slate-900/40 rounded-xl border border-slate-800">
          <p class="text-slate-400 text-sm">No hay clientes registrados todavía.</p>
        </div>
      {:else}
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          {#each clients as client}
            {@const status = getDeliveryStatus(client)}
            {@const balance = getBalanceBadge(client)}
            {@const tarifa = obtenerPrecioCliente(client)}
            {@const lastDelivery = getEffectiveLastDelivery(client)}
            {@const freq = getEffectiveFrequency(client)}
            <div class="bg-slate-800/80 border border-slate-700/80 rounded-xl p-4 space-y-3 shadow-md hover:border-cyan-500/50 transition-all min-w-0">
              <div class="flex justify-between items-start gap-2">
                <div class="min-w-0">
                  <h3 class="font-bold text-base text-slate-100 break-words">{client.name}</h3>
                  <p class="text-xs text-cyan-400">📞 {client.phone || 'Sin teléfono'}</p>
                </div>
                <div class="text-right flex flex-col items-end gap-1 shrink-0">
                  <span class="text-xs bg-slate-900 px-2.5 py-1 rounded-md border border-slate-700 text-slate-300 font-semibold">
                    {Number(client.defaultGarafones) || 2} Garrafón(es) · ${tarifa}
                  </span>
                </div>
              </div>

              <div class="flex items-center justify-between gap-2 text-xs px-3 py-2 rounded-lg border {status.class}">
                <span>Estado de consumo:</span>
                <strong class="font-bold text-right">{status.text}</strong>
              </div>

              <div class="flex items-center justify-between gap-2 text-xs px-3 py-1.5 rounded-lg border {balance.class}">
                <span>Cuenta:</span>
                <strong class="font-bold">{balance.text}</strong>
              </div>

              <div class="text-xs text-slate-300 space-y-1 bg-slate-900/50 p-2.5 rounded-lg border border-slate-800 break-words">
                <p><strong class="text-slate-400">Dirección:</strong> {client.address || 'No especificada'}</p>
                {#if client.mapLink}
                  <p>
                    <a href={client.mapLink} target="_blank" rel="noopener noreferrer" class="text-cyan-400 hover:underline inline-flex items-center gap-1 font-medium mt-1">
                      🗺️ Abrir ubicación en Google Maps
                    </a>
                  </p>
                {/if}
              </div>

              <div class="grid grid-cols-2 gap-2 text-xs pt-1">
                <div class="bg-slate-900/80 p-2 rounded border border-slate-800 text-center">
                  <span class="text-slate-400 block">Envases Prestados</span>
                  <strong class="text-cyan-300 text-sm">{Number(client.prestados) || 0}</strong>
                </div>
                <div class="bg-slate-900/80 p-2 rounded border border-slate-800 text-center">
                  <span class="text-slate-400 block">Envases Rotos</span>
                  <strong class="text-amber-400 text-sm">{Number(client.rotos) || 0}</strong>
                  <span class="text-[10px] block text-slate-500">
                    {(Number(client.rotos) || 0) > 2 ? '⚠️ Asignar garrafón desgastado' : '✨ Garrafón en buen estado'}
                  </span>
                </div>
              </div>

              <div class="text-[11px] text-slate-400 pt-1 flex justify-between items-center gap-2 border-t border-slate-700/50">
                <span>Última entrega: <strong class="text-slate-200">{lastDelivery || 'Ninguna'}</strong></span>
                <span>Frecuencia: <strong class="text-slate-200">{freq} días</strong></span>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  </div>

  <!-- Acción secundaria hasta abajo -->
  <div class="flex flex-wrap justify-center items-center gap-3 bg-slate-800/60 p-4 rounded-xl border border-slate-700">
    <button 
      type="button"
      onclick={() => showModal = true}
      disabled={savingClient || creatingOrder}
      class="bg-cyan-500 hover:bg-cyan-600 disabled:opacity-50 text-slate-950 font-bold px-5 py-2.5 rounded-lg text-sm transition-colors shadow-lg flex items-center justify-center gap-2 cursor-pointer"
    >
      ➕ Nuevo Cliente
    </button>
  </div>

  <!-- Modal para Montar Deuda -->
  {#if showDebtModal && debtTargetClient}
    {@const currentBalanceInfo = describirSaldoCuenta(debtTargetClient.saldoCuenta)}
    <div class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex justify-center items-center p-4 z-50">
      <div class="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-sm p-5 space-y-4 shadow-2xl">
        <div class="flex justify-between items-center border-b border-slate-800 pb-3">
          <h3 class="text-base font-bold text-rose-300">💳 Montar Deuda</h3>
          <button
            type="button"
            disabled={mountingDebt}
            onclick={() => (showDebtModal = false)}
            class="text-slate-400 hover:text-white disabled:opacity-50 font-bold text-lg cursor-pointer"
          >✕</button>
        </div>

        <form onsubmit={handleMountDebt} class="space-y-4 text-sm">
          <div class="space-y-1 text-xs text-slate-300">
            <p>Cliente: <strong class="text-slate-100">{debtTargetClient.name}</strong></p>
            <p>Cuenta actual: <strong class="text-slate-100">{currentBalanceInfo.etiqueta}</strong></p>
          </div>

          <div>
            <label class="block text-xs text-slate-400 mb-1">Monto a cargar ($)</label>
            <input
              type="number"
              min="0.5"
              step="0.5"
              bind:value={debtAmount}
              required
              disabled={mountingDebt}
              placeholder="Ej. 50"
              class="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-rose-400 focus:outline-none"
            />
          </div>

          <div class="flex justify-end gap-2 pt-3 border-t border-slate-800">
            <button
              type="button"
              disabled={mountingDebt}
              onclick={() => (showDebtModal = false)}
              class="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-300 rounded-lg text-xs font-medium cursor-pointer"
            >Cancelar</button>
            <button
              type="submit"
              disabled={mountingDebt}
              class="px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold rounded-lg cursor-pointer"
            >{mountingDebt ? 'Guardando...' : 'Montar deuda'}</button>
          </div>
        </form>
      </div>
    </div>
  {/if}

  <!-- Modal para Levantar Pedido Rápido a Ruta -->
  {#if showNewOrderModal}
    {@const todayKey = getTodayDateKey()}
    <div class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex justify-center items-center p-4 z-50">
      <div class="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
        <div class="flex justify-between items-center border-b border-slate-800 pb-3">
          <h3 class="text-lg font-bold text-cyan-300">🚚 Levantar Pedido para la Ruta</h3>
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
              bind:value={selectedOrderClientId}
              onchange={handleSelectOrderClientChange}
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
                bind:value={customOrderGarafones}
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
              📅 Quedará marcado como <strong>programado para {orderScheduledDate}</strong> (no estorbará la ruta de hoy).
            </p>
          {/if}

          {#if selectedOrderClient}
            {@const tarifaPreview = obtenerPrecioCliente(selectedOrderClient)}
            {@const totalPreview = (Number(customOrderGarafones) || 0) * tarifaPreview}
            {@const balancePreview = getBalanceBadge(selectedOrderClient)}
            <div class="bg-slate-950/70 border border-slate-800 rounded-lg p-3 text-xs space-y-1">
              <div class="flex justify-between text-slate-300">
                <span>Tarifa del cliente:</span>
                <strong class="text-cyan-300">${tarifaPreview.toFixed(2)} / garrafón</strong>
              </div>
              <div class="flex justify-between text-slate-300">
                <span>Total estimado:</span>
                <strong class="text-emerald-300">${totalPreview.toFixed(2)}</strong>
              </div>
              <div class="flex justify-between text-slate-300">
                <span>Saldo actual:</span>
                <strong>{balancePreview.text}</strong>
              </div>
            </div>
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
              class="px-5 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold rounded-lg shadow-md cursor-pointer"
            >{creatingOrder ? 'Añadiendo...' : 'Mandar a la Ruta'}</button>
          </div>
        </form>
      </div>
    </div>
  {/if}

  <!-- Modal para Nuevo Cliente -->
  {#if showModal}
    <div class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex justify-center items-center p-4 z-50">
      <div class="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto min-w-0">
        <div class="flex justify-between items-center border-b border-slate-800 pb-3">
          <h3 class="text-lg font-bold text-cyan-300">Registrar Nuevo Cliente</h3>
          <button
            type="button"
            disabled={savingClient}
            onclick={() => showModal = false}
            class="text-slate-400 hover:text-white disabled:opacity-50 font-bold text-lg cursor-pointer"
          >✕</button>
        </div>

        <form onsubmit={handleAddClient} class="space-y-4 text-sm min-w-0">
          <div class="min-w-0">
            <label class="block text-xs text-slate-400 mb-1">Nombre Completo del Cliente</label>
            <input type="text" bind:value={newClient.name} required disabled={savingClient} placeholder="Ej. Juan Pérez" class="w-full min-w-0 bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none" />
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 min-w-0">
            <div class="min-w-0">
              <label class="block text-xs text-slate-400 mb-1">Teléfono / WhatsApp</label>
              <input type="text" bind:value={newClient.phone} disabled={savingClient} placeholder="Ej. 5512345678" class="w-full min-w-0 bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none" />
            </div>
            <div class="min-w-0">
              <label class="block text-xs text-slate-400 mb-1">Garrafones Habituales</label>
              <input type="number" min="1" bind:value={newClient.defaultGarafones} disabled={savingClient} class="w-full min-w-0 bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none" />
            </div>
            <div class="min-w-0">
              <label class="block text-xs text-slate-400 mb-1">Precio Garrafón ($)</label>
              <input type="number" min="1" step="0.5" bind:value={newClient.precioGarrafon} required disabled={savingClient} class="w-full min-w-0 bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none" />
              <div class="flex gap-1 mt-1">
                {#each [20, 25, 30] as preset}
                  <button
                    type="button"
                    onclick={() => (newClient.precioGarrafon = preset)}
                    class="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 cursor-pointer"
                  >${preset}</button>
                {/each}
              </div>
            </div>
          </div>

          <div class="min-w-0">
            <label class="block text-xs text-slate-400 mb-1">Dirección y Señas Particulares</label>
            <textarea bind:value={newClient.address} rows="2" disabled={savingClient} placeholder="Ej. Calle Morelos #123, zaguán negro" class="w-full min-w-0 bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none"></textarea>
          </div>

          <div class="min-w-0">
            <label class="block text-xs text-slate-400 mb-1">Link de Google Maps</label>
            <input type="url" bind:value={newClient.mapLink} oninput={handleMapLinkInput} disabled={savingClient} placeholder="https://maps.app.goo.gl/..." class="w-full min-w-0 bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none" />
          </div>

          <div class="min-w-0">
            <label class="block text-xs text-slate-400 mb-1">Coordenadas (lat, lng) <span class="text-slate-500">— se llenan solas con link largo o pégalas si el link es corto</span></label>
            <input type="text" bind:value={newClient.coordsText} disabled={savingClient} placeholder="Ej. 19.508123, -99.014256" class="w-full min-w-0 bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none" />
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 min-w-0">
            <div class="min-w-0">
              <label class="block text-xs text-slate-400 mb-1">Frecuencia de Compra (días)</label>
              <input type="number" min="1" bind:value={newClient.frecuenciaDias} disabled={savingClient} class="w-full min-w-0 bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none" />
            </div>
            <div class="min-w-0">
              <label class="block text-xs text-slate-400 mb-1">Envases Prestados</label>
              <input type="number" min="0" bind:value={newClient.prestados} disabled={savingClient} class="w-full min-w-0 bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none" />
            </div>
            <div class="min-w-0">
              <label class="block text-xs text-slate-400 mb-1">Envases Rotos</label>
              <input type="number" min="0" bind:value={newClient.rotos} disabled={savingClient} class="w-full min-w-0 bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-slate-100 focus:border-cyan-400 focus:outline-none" />
            </div>
          </div>

          <div class="flex justify-end gap-3 pt-4 border-t border-slate-800">
            <button
              type="button"
              disabled={savingClient}
              onclick={() => showModal = false}
              class="px-4 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-300 rounded-lg font-medium cursor-pointer"
            >Cancelar</button>
            <button
              type="submit"
              disabled={savingClient}
              class="px-5 py-2 bg-cyan-500 hover:bg-cyan-600 disabled:opacity-50 text-slate-950 font-bold rounded-lg shadow-md cursor-pointer"
            >{savingClient ? 'Guardando...' : 'Guardar Cliente'}</button>
          </div>
        </form>
      </div>
    </div>
  {/if}
</div>