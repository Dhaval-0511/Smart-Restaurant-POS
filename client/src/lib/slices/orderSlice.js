// A-2: Order slice — draft orders, cart operations, payment, kitchen sync
import { orderApi, sessionApi } from "../api.js";

const uid = () => Math.random().toString(36).slice(2, 10);

export const orderSlice = (set, get) => ({
  // ── Order state ────────────────────────────────────────
  orders: [],
  draftOrderId: null,

  // ── Orders (local for now, sync on pay) ───────────────
  createDraftOrder: (tableId, customerId = null, orderType = 'DINE_IN') => {
    const id = uid();
    const now = new Date();
    const d = String(now.getDate()).padStart(2, '0');
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const y = now.getFullYear();
    const sequence = String(get().orders.length + 1).padStart(4, "0");
    const number = `ORD-${d}${m}${y}${sequence}`;
    const o = {
      id, number, tableId, customerId,
      orderType,
      lines: [], subtotal: 0, tax: 0,
      discountTotal: 0, total: 0,
      isLocal: true,   // F-2: marks this as a local draft (not yet in DB)
      status: "Draft",
      createdAt: Date.now(),
      employeeId: get().currentUserId ?? undefined,
      sessionId: get().currentSessionId ?? undefined,
    };
    set({ orders: [o, ...get().orders], draftOrderId: id });
    return id;
  },
  setDraftOrder: (id) => set({ draftOrderId: id }),
  updateOrder: (id, patch) =>
    set((s) => ({ orders: s.orders.map((o) => (o.id === id ? { ...o, ...patch } : o)) })),
  deleteOrder: (id) =>
    set((s) => ({
      orders: s.orders.filter((o) => o.id !== id),
      draftOrderId: s.draftOrderId === id ? null : s.draftOrderId,
    })),

  addLine: (orderId, productId) => {
    // Guard: never mutate a cancelled order
    const targetOrder = get().orders.find((x) => x.id === orderId);
    if (!targetOrder || targetOrder.status === 'Cancelled') return;

    const p = get().products.find((x) => x.id === productId);
    if (!p) return;
    set((s) => ({
      orders: s.orders.map((o) => {
        if (o.id !== orderId) return o;
        const ex = o.lines.find((l) => l.productId === productId);
        const lines = ex
          ? o.lines.map((l) => (l.productId === productId ? { ...l, qty: l.qty + 1 } : l))
          : [...o.lines, { productId, qty: 1, unitPrice: p.price }];
        return { ...o, lines };
      }),
    }));
    get().recalcOrder(orderId);
  },

  setLineQty: (orderId, productId, qty) => {
    // Guard: never mutate a cancelled order
    const targetOrder = get().orders.find((x) => x.id === orderId);
    if (!targetOrder || targetOrder.status === 'Cancelled') return;

    set((s) => ({
      orders: s.orders.map((o) => {
        if (o.id !== orderId) return o;
        const lines =
          qty <= 0
            ? o.lines.filter((l) => l.productId !== productId)
            : o.lines.map((l) => (l.productId === productId ? { ...l, qty } : l));
        return { ...o, lines };
      }),
    }));
    get().recalcOrder(orderId);
  },
  removeLine: (orderId, productId) => get().setLineQty(orderId, productId, 0),

  recalcOrder: (orderId, couponCode, autoPromoId) => {
    const s = get();
    const o = s.orders.find((x) => x.id === orderId);
    if (!o) return;
    const products = s.products;

    // ── Step 1: evaluate product-level promotions ─────────────
    // Find all active PRODUCT promotions
    const productPromos = s.coupons.filter(
      (c) => c.active && c.type === "Promotion" && c.apply === "Product"
    );

    let subtotal = 0;
    let tax = 0;
    let productDiscountTotal = 0;

    const newLines = o.lines.map((l) => {
      const p = products.find((x) => x.id === l.productId);
      if (!p) return l;
      const lineGross = l.qty * l.unitPrice;
      subtotal += lineGross;
      tax += (lineGross * p.tax) / 100;

      // Check if any product-level promo matches this line
      const matchedPromo = productPromos.find(
        (c) => c.productId === l.productId && l.qty >= (c.minQty ?? 1)
      );

      if (matchedPromo) {
        const discAmt =
          matchedPromo.discountKind === "percent"
            ? (lineGross * matchedPromo.discountValue) / 100
            : Math.min(matchedPromo.discountValue, lineGross);
        productDiscountTotal += discAmt;
        return {
          ...l,
          productDiscount: {
            label:
              matchedPromo.discountKind === "percent"
                ? `${matchedPromo.discountValue}% off on ₹${lineGross.toFixed(0)}`
                : `₹${matchedPromo.discountValue} off on ₹${lineGross.toFixed(0)}`,
            amount: discAmt,
            promoId: matchedPromo.id,
          },
        };
      }
      // Clear stale productDiscount if promo no longer matches
      return { ...l, productDiscount: undefined };
    });

    // ── Step 2: evaluate Order-level auto promotion + manual Coupon (STACKABLE) ──
    const baseForOrderDisc = subtotal;
    const totalQty = o.lines.reduce((sum, l) => sum + (Number(l.qty) || 0), 0);

    let promoDiscount = 0;
    let promoLabel = null;
    let appliedPromoId = null;

    if (autoPromoId) {
      const c = s.coupons.find((x) => x.id === autoPromoId && x.active);
      if (c) {
        promoDiscount = c.discountKind === "percent" ? (baseForOrderDisc * c.discountValue) / 100 : c.discountValue;
        promoLabel = c.name;
        appliedPromoId = c.id;
      }
    } else {
      const validPromos = s.coupons.filter(
        (c) =>
          c.active &&
          c.type === "Promotion" &&
          c.apply === "Order" &&
          (c.minOrderAmount ?? 0) <= baseForOrderDisc &&
          (!c.minQty || c.minQty <= totalQty)
      );

      if (validPromos.length > 0) {
        const best = validPromos.reduce((prev, curr) => {
          const pAmt = prev.discountKind === "percent" ? (baseForOrderDisc * prev.discountValue) / 100 : prev.discountValue;
          const cAmt = curr.discountKind === "percent" ? (baseForOrderDisc * curr.discountValue) / 100 : curr.discountValue;
          return cAmt > pAmt ? curr : prev;
        });
        promoDiscount = best.discountKind === "percent" ? (baseForOrderDisc * best.discountValue) / 100 : best.discountValue;
        promoLabel = best.name;
        appliedPromoId = best.id;
      }
    }

    // ── Step 3: stack active manual Coupon code ON TOP of promotion discount ──
    const requestedCode = couponCode !== undefined ? couponCode : o.appliedCoupon;
    let couponDiscount = 0;
    let couponLabel = null;
    let appliedCoupon = null;
    let appliedCouponId = null;

    if (requestedCode && String(requestedCode).trim()) {
      const normalized = String(requestedCode).trim().toUpperCase();
      const c = s.coupons.find(
        (x) => x.active && x.type === "Coupon" && x.code?.toUpperCase() === normalized
      );
      if (c) {
        couponDiscount = c.discountKind === "percent" ? (baseForOrderDisc * c.discountValue) / 100 : c.discountValue;
        couponLabel = `${c.code} (${c.discountKind === "percent" ? c.discountValue + "%" : "₹" + c.discountValue})`;
        appliedCoupon = c.code;
        appliedCouponId = c.id;
      }
    }

    const r2 = (n) => Math.round(n * 100) / 100;
    const grossTotal = r2(r2(subtotal) + r2(tax));
    const discountTotal = Math.min(grossTotal, r2(productDiscountTotal + promoDiscount + couponDiscount));
    const discountLabel = [promoLabel, couponLabel].filter(Boolean).join(" + ") || undefined;
    const total = Math.max(0, r2(grossTotal - discountTotal));

    set((st) => ({
      orders: st.orders.map((x) =>
        x.id === orderId
          ? {
              ...x,
              lines: newLines,
              subtotal:      r2(subtotal),
              tax:           r2(tax),
              discountTotal,
              discountLabel,
              appliedCoupon,
              appliedCouponId,
              appliedPromoId,
              total,
            }
          : x
      ),
    }));
  },

  sendOrderToKitchen: async (orderId) => {
    const s = get();
    const o = s.orders.find((x) => x.id === orderId);
    if (!o || !o.lines.length) return;

    let sessionId = get().currentSessionId;
    if (!sessionId) {
      throw new Error("No active session. Please log out and log in again.");
    }

    // Determine whether this order is still local-only or already saved in DB
    const isLocalDraft = o.isLocal ?? (orderId.length <= 15);
    const isDbOrder = !isLocalDraft;

    // Calculate delta: lines added since the last kitchen send
    const lastSentLines = o.lastSentLines || []; // array of { productId, qty }
    const deltaLines = o.lines.filter((l) => {
      const prevLine = lastSentLines.find((ls) => ls.productId === l.productId);
      // Include if new product OR quantity increased
      if (!prevLine) return true;
      if (l.qty > prevLine.qty) return true;
      return false;
    }).map((l) => {
      const prevLine = lastSentLines.find((ls) => ls.productId === l.productId);
      const deltaQty = prevLine ? l.qty - prevLine.qty : l.qty;
      return { ...l, qty: deltaQty };
    });

    if (deltaLines.length === 0) {
      // Nothing new to send — just mark as sent
      set((state) => ({
        orders: state.orders.map((ord) =>
          ord.id === orderId
            ? { ...ord, sentToKitchen: true, lastSentLines: o.lines.map((l) => ({ productId: l.productId, qty: l.qty })) }
            : ord
        ),
      }));
      return;
    }

    try {
      if (isDbOrder) {
        // ── Re-send: append only new/changed items to the existing order ──
        await orderApi.appendItems(orderId, deltaLines.map((l) => ({
          productId: l.productId,
          quantity: l.qty,
          unitPrice: l.unitPrice,
        })));

        // Mark sent and update lastSentLines snapshot
        set((state) => ({
          orders: state.orders.map((ord) =>
            ord.id === orderId
              ? {
                  ...ord,
                  sentToKitchen: true,
                  lastSentLines: o.lines.map((l) => ({ productId: l.productId, qty: l.qty })),
                }
              : ord
          ),
        }));
      } else {
        // ── First send: create a new DB order ──
        let savedOrder;
        try {
          savedOrder = await orderApi.create({
            sessionId,
            tableId: o.tableId || null,
            customerId: o.customerId,
            employeeId: o.employeeId ?? get().currentUserId,
            orderType: o.orderType || 'DINE_IN',
            discountAmount: o.discountTotal ?? 0,
            couponId: o.appliedCouponId || null,
            items: o.lines.map((l) => ({ productId: l.productId, quantity: l.qty, unitPrice: l.unitPrice })),
          });
        } catch (firstErr) {
          // Self-healing session recovery
          if (firstErr.message?.toLowerCase().includes("session")) {
            console.warn("Session error during order creation, attempting session recovery...");
            const activeSess = await sessionApi.getOpenSession().catch(() => null);
            let newSessionId = activeSess?.id;
            if (!newSessionId) {
              const sess = await sessionApi.open({ userId: get().currentUserId }).catch(() => null);
              newSessionId = sess?.id;
            }
            if (newSessionId) {
              sessionId = newSessionId;
              set({ currentSessionId: newSessionId });
              savedOrder = await orderApi.create({
                sessionId: newSessionId,
                tableId: o.tableId || null,
                customerId: o.customerId,
                employeeId: o.employeeId ?? get().currentUserId,
                orderType: o.orderType || 'DINE_IN',
                discountAmount: o.discountTotal ?? 0,
                couponId: o.appliedCouponId || null,
                items: o.lines.map((l) => ({ productId: l.productId, quantity: l.qty, unitPrice: l.unitPrice })),
              });
            } else {
              throw firstErr;
            }
          } else {
            throw firstErr;
          }
        }

        // Replace local draft ID with the real DB ID and clear isLocal so payOrder updates instead of re-creating
        set((state) => ({
          orders: state.orders.map((ord) =>
            ord.id === orderId
              ? {
                  ...ord,
                  id: savedOrder.id,
                  number: savedOrder.orderNumber,
                  sessionId,
                  isLocal: false,
                  sentToKitchen: true,
                  lastSentLines: o.lines.map((l) => ({ productId: l.productId, qty: l.qty })),
                }
              : ord
          ),
          draftOrderId: state.draftOrderId === orderId ? savedOrder.id : state.draftOrderId,
        }));
      }

      // Fetch fresh KDS state
      await get().fetchKds();
    } catch (err) {
      console.error("sendOrderToKitchen failed:", err);
      throw new Error(err.message || "Failed to send order to kitchen");
    }
  },

  payOrder: async (orderId, paymentMethodId, amountPaid, ref) => {
    const o = get().orders.find((x) => x.id === orderId);
    if (!o) return;
    // Mark paid locally immediately (optimistic update)
    get().updateOrder(orderId, { status: "Paid", paymentMethodId, amountPaid, paymentRef: ref });
    try {
      // A-7 fix: determine if this order already exists in DB or is a local draft
      // isLocal flag is set on drafts created by createDraftOrder; fall back to length heuristic
      const isLocal = o.isLocal ?? (orderId.length <= 15);
      if (!isLocal) {
        // ── Existing DB order: update status + persist final discount/coupon + payment ──
        await orderApi.update(orderId, {
          status: "PAID",
          paymentMethod: paymentMethodId,
          paymentReference: ref,
          discountAmount: o.discountTotal ?? 0,
          couponId: o.appliedCouponId || null,
        });
      } else {
        // ── Local draft: create on server as DRAFT, then mark PAID ───────
        const sessionId = o.sessionId ?? get().currentSessionId;
        if (sessionId) {
          const created = await orderApi.create({
            sessionId,
            tableId:    o.tableId || null,
            customerId: o.customerId || null,
            employeeId: o.employeeId ?? get().currentUserId,
            orderType:  o.orderType ?? 'DINE_IN',
            discountAmount: o.discountTotal ?? 0,
            couponId: o.appliedCouponId || null,
            items: o.lines.map((l) => ({ productId: l.productId, quantity: l.qty, unitPrice: l.unitPrice })),
          });
          // Now mark it PAID with payment details and sync DB ID/number cleanly
          if (created?.id) {
            await orderApi.update(created.id, {
              status:           "PAID",
              paymentMethod:    paymentMethodId,
              paymentReference: ref,
              discountAmount:   o.discountTotal ?? 0,
              couponId:         o.appliedCouponId || null,
            });
            set((state) => ({
              orders: state.orders.map((ord) =>
                ord.id === orderId
                  ? { ...ord, id: created.id, number: created.orderNumber, sessionId, isLocal: false }
                  : ord
              ),
              draftOrderId: state.draftOrderId === orderId ? created.id : state.draftOrderId,
            }));
          }
        }
      }
    } catch (err) {
      console.error("Failed to sync payment to server:", err);
    }
  },

  fetchOrders: async () => {
    try {
      const res = await orderApi.getAll();
      const raw = Array.isArray(res) ? res : [];

      const dbOrders = raw.map(o => ({
        id: o.id,
        number: o.orderNumber,
        sessionId: o.sessionId,
        tableId: o.tableId,
        customerId: o.customerId,
        employeeId: o.employeeId,
        isLocal: false,
        status: o.status === "PAID" ? "Paid" : o.status === "CANCELLED" ? "Cancelled" : "Draft",
        subtotal: parseFloat(o.subtotal) || 0,
        tax: parseFloat(o.taxAmount) || 0,
        discountTotal: parseFloat(o.discountAmount) || 0,
        total: parseFloat(o.total) || 0,
        paymentMethod: o.paymentMethod || undefined,
        paymentMethodId: o.paymentMethod || undefined,
        paymentRef: o.paymentReference || undefined,
        createdAt: o.createdAt ? new Date(o.createdAt).getTime() : Date.now(),
        sentToKitchen: o.kitchenOrders && o.kitchenOrders.length > 0,
        orderType: o.orderType || 'DINE_IN',
        lines: (o.orderItems || []).map(item => ({
          productId: item.productId,
          qty: parseFloat(item.quantity) || 1,
          unitPrice: parseFloat(item.unitPrice) || 0,
          productDiscount: item.promotionId ? { promoId: item.promotionId } : undefined
        }))
      }));

      set(st => {
        // Keep unsaved local drafts and merge DB orders newest-first
        const merged = [...st.orders.filter((o) => o.isLocal)];
        dbOrders.forEach(dbo => {
          const existingLocal = st.orders.find(mo => mo.id === dbo.id);
          if (existingLocal && dbo.status === "Draft" && existingLocal.status !== "Draft") {
            merged.push({ ...dbo, ...existingLocal });
          } else if (existingLocal) {
            merged.push({ ...existingLocal, ...dbo });
          } else {
            merged.push(dbo);
          }
        });
        merged.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        return { orders: merged };
      });
    } catch (e) {
      console.error("fetchOrders error", e);
    }
  },
});
