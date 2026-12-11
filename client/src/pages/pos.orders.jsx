import { useNavigate } from "react-router-dom";
import { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useStore } from "@/lib/store";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { format } from "date-fns";
import { Search, Trash2, Edit, Clock, ChefHat, CheckCircle2, Flame, Timer, Printer, Download, Filter, X } from "lucide-react";
import { ReceiptPrint } from "@/components/ReceiptPrint";
// jsPDF/autoTable loaded on-demand only when PDF is downloaded

// ─── Live Kitchen Status Badge ─────────────────────────────────────────────

const STAGE_CONFIG = {
  ToCook: {
    label: "To Cook",
    icon: ChefHat,
    dot: "bg-slate-400",
    bg: "bg-slate-50 border-slate-200 text-slate-600",
    pulse: false,
  },
  Preparing: {
    label: "Preparing",
    icon: Flame,
    dot: "bg-amber-500",
    bg: "bg-amber-50 border-amber-300 text-amber-700",
    pulse: true,
  },
  Completed: {
    label: "Ready",
    icon: CheckCircle2,
    dot: "bg-emerald-500",
    bg: "bg-emerald-50 border-emerald-300 text-emerald-700",
    pulse: false,
  },
};

function ElapsedTimer({ createdAt, stage }) {
  const [elapsed, setElapsed] = useState(() =>
    Math.floor((Date.now() - createdAt) / 1000)
  );

  useEffect(() => {
    if (stage === "Completed") return;
    const id = setInterval(() => {
      setElapsed(Math.floor((Date.now() - createdAt) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [createdAt, stage]);

  if (stage === "Completed") return null;

  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  const isLate = mins >= 15;
  const isWarning = mins >= 10;

  return (
    <span
      className={`flex items-center gap-0.5 text-[10px] font-bold ${
        isLate
          ? "text-rose-500"
          : isWarning
          ? "text-amber-600"
          : "text-[#6F4E37]/60"
      }`}
    >
      <Timer className="w-2.5 h-2.5" />
      {mins}:{secs.toString().padStart(2, "0")}
    </span>
  );
}

function KitchenBadge({ orderId }) {
  const ticket = useStore((s) => s.kds.find((k) => k.orderId === orderId));

  if (!ticket) return null; // order not sent to kitchen yet

  const cfg = STAGE_CONFIG[ticket.stage] || STAGE_CONFIG.ToCook;
  const Icon = cfg.icon;

  return (
    <div className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-full border text-[11px] font-extrabold ${cfg.bg}`}>
      {cfg.pulse ? (
        <span className="relative flex h-2 w-2">
          <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${cfg.dot}`} />
          <span className={`relative inline-flex rounded-full h-2 w-2 ${cfg.dot}`} />
        </span>
      ) : (
        <span className={`w-2 h-2 rounded-full ${cfg.dot}`} />
      )}
      <Icon className="w-3 h-3" />
      {cfg.label}
      <ElapsedTimer createdAt={ticket.createdAt} stage={ticket.stage} />
    </div>
  );
}

// ─── Item-level status in detail modal ────────────────────────────────────

const ITEM_STATUS_CFG = {
  ToCook:    { label: "To Cook",    cls: "bg-slate-100 text-slate-500 border-slate-200" },
  Preparing: { label: "Preparing",  cls: "bg-amber-50 text-amber-700 border-amber-200" },
  Completed: { label: "Ready ✓",   cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
};

function KitchenDetailPanel({ orderId, lines, products }) {
  const ticket = useStore((s) => s.kds.find((k) => k.orderId === orderId));
  if (!ticket) return null;

  const cfg = STAGE_CONFIG[ticket.stage] || STAGE_CONFIG.ToCook;

  return (
    <div className="border border-[#6F4E37]/15 rounded-2xl overflow-hidden">
      {/* header */}
      <div className={`flex items-center justify-between px-3 py-2 ${cfg.bg} border-b border-[#6F4E37]/10`}>
        <div className="flex items-center gap-2">
          <ChefHat className="w-3.5 h-3.5" />
          <span className="font-extrabold text-xs uppercase tracking-wider">Kitchen Status</span>
        </div>
        <div className="flex items-center gap-1.5">
          <KitchenBadge orderId={orderId} />
        </div>
      </div>

      {/* per-item statuses */}
      <div className="divide-y divide-[#6F4E37]/8">
        {lines.map((l) => {
          const p = products.find((x) => x.id === l.productId);
          const kdsItem = ticket.items.find((ki) => ki.productId === l.productId);
          const itemStage = kdsItem?.done ? "Completed" : ticket.stage;
          const statusCfg = ITEM_STATUS_CFG[itemStage] || ITEM_STATUS_CFG.ToCook;

          return (
            <div
              key={l.productId}
              className="flex items-center justify-between px-3 py-2 bg-white"
            >
              <span className="text-xs font-semibold text-[#2B2118]">
                {p?.name || "Unknown"}{" "}
                <span className="text-[#6F4E37]/60">× {l.qty}</span>
              </span>
              <span
                className={`text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full border ${statusCfg.cls}`}
              >
                {statusCfg.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Main Page ─────────────────────────────────────────────────────────────

export default function OrdersPage() {
  const orders = useStore((s) => s.orders);
  const customers = useStore((s) => s.customers);
  const products = useStore((s) => s.products);
  const paymentMethods = useStore((s) => s.paymentMethods);
  const tables = useStore((s) => s.tables);
  const deleteOrder = useStore((s) => s.deleteOrder);
  const setDraftOrder = useStore((s) => s.setDraftOrder);
  const setCurrentTable = useStore((s) => s.setCurrentTable);
  const fetchKds = useStore((s) => s.fetchKds);
  const fetchOrders = useStore((s) => s.fetchOrders);
  const navigate = useNavigate();

  const [q, setQ] = useState("");
  const [selected, setSelected] = useState(null);
  const [page, setPage] = useState(1);
  const [printOrder, setPrintOrder] = useState(null);
  const PAGE_SIZE = 10;

  // ── Filter & Sort state ───────────────────────────────────────
  const [dateFilter, setDateFilter] = useState("all"); // all | today | week | month
  const [statusFilter, setStatusFilter] = useState("all"); // all | Paid | Draft | Cancelled
  const [sortBy, setSortBy] = useState("date_desc"); // date_desc | date_asc | name_asc | name_desc | amount_desc | amount_asc

  const handlePrintOrder = (ord) => {
    setPrintOrder(ord);
    setTimeout(() => {
      window.print();
    }, 80);
  };

  const handleDownloadPdf = async (ord) => {
    try {
      const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import("jspdf"),
        import("jspdf-autotable"),
      ]);
      const doc = new jsPDF();
      const customerObj = customers.find((c) => c.id === ord.customerId);
      const tableObj = tables.find((t) => t.id === ord.tableId);
      const tableStr = ord.orderType === "TAKEAWAY" ? "Takeaway" : tableObj ? `Table ${tableObj.number}` : "Dine-in";
      const dateStr = ord.createdAt ? format(new Date(ord.createdAt), "PPP p") : format(new Date(), "PPP p");

      doc.setFontSize(18); doc.setTextColor(111, 78, 55);
      doc.text("CAFE POS – TAX INVOICE", 14, 20);
      doc.setFontSize(10); doc.setTextColor(100);
      doc.text(`Order: #${ord.number || ord.id.slice(0, 6)}   |   Date: ${dateStr}`, 14, 28);
      doc.text(`Customer: ${customerObj?.name || "Guest"}   |   Type: ${tableStr}`, 14, 34);

      const itemsData = (ord.lines || []).map((l, idx) => {
        const prod = products.find((p) => p.id === l.productId);
        const qty = Number(l.qty || 0);
        const price = Number(l.unitPrice || 0);
        return [idx + 1, prod?.name || "Item", qty, `₹${price.toFixed(2)}`, `₹${(qty * price).toFixed(2)}`];
      });

      autoTable(doc, {
        startY: 40,
        head: [["#", "Item", "Qty", "Price", "Total"]],
        body: itemsData,
        headStyles: { fillColor: [111, 78, 55] },
        alternateRowStyles: { fillColor: [250, 243, 224] },
      });

      const finalY = doc.lastAutoTable ? doc.lastAutoTable.finalY : 80;
      doc.setFontSize(10); doc.setTextColor(80);
      const sub = Number(ord.subtotal || 0).toFixed(2);
      const tax = Number(ord.tax || 0).toFixed(2);
      const tot = Number(ord.total || 0).toFixed(2);
      doc.text(`Subtotal: ₹${sub}`, 135, finalY + 10);
      doc.text(`GST (5%): ₹${tax}`, 135, finalY + 16);
      doc.setFontSize(12); doc.setTextColor(111, 78, 55);
      doc.text(`Total Paid: ₹${tot}`, 135, finalY + 24);

      doc.save(`Bill_${ord.number || ord.id.slice(0, 6)}.pdf`);
    } catch (err) {
      console.error("PDF download failed:", err);
      alert("PDF download failed. Please try again.");
    }
  };

  // Reset to page 1 whenever any filter changes
  useEffect(() => { setPage(1); }, [q, dateFilter, statusFilter, sortBy]);

  // Keep orders + KDS data fresh while this page is open
  useEffect(() => {
    fetchOrders();
    fetchKds();
    const id = setInterval(fetchKds, 5000);
    return () => clearInterval(id);
  }, [fetchOrders, fetchKds]);

  // ── Date range helpers ──────────────────────────────────────────
  const getDateBounds = () => {
    const now = new Date();
    if (dateFilter === "today") {
      const start = new Date(now); start.setHours(0, 0, 0, 0);
      const end = new Date(now); end.setHours(23, 59, 59, 999);
      return { start, end };
    }
    if (dateFilter === "week") {
      const start = new Date(now);
      const day = start.getDay();
      start.setDate(start.getDate() - (day === 0 ? 6 : day - 1));
      start.setHours(0, 0, 0, 0);
      const end = new Date(now); end.setHours(23, 59, 59, 999);
      return { start, end };
    }
    if (dateFilter === "month") {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      const end = new Date(now); end.setHours(23, 59, 59, 999);
      return { start, end };
    }
    return null;
  };

  const filtered = orders.filter((o) => {
    // Text search
    if (q) {
      const c = customers.find((x) => x.id === o.customerId);
      const s = q.toLowerCase();
      if (!c?.name?.toLowerCase().includes(s) && !String(o.number || "").toLowerCase().includes(s)) return false;
    }
    // Status filter
    if (statusFilter !== "all" && o.status !== statusFilter) return false;
    // Date filter
    const bounds = getDateBounds();
    if (bounds && o.createdAt) {
      const d = new Date(o.createdAt);
      if (d < bounds.start || d > bounds.end) return false;
    }
    return true;
  });

  // ── Sorting ─────────────────────────────────────────────────────
  const sorted = [...filtered].sort((a, b) => {
    if (sortBy === "date_desc") return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    if (sortBy === "date_asc")  return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
    if (sortBy === "amount_desc") return (Number(b.total) || 0) - (Number(a.total) || 0);
    if (sortBy === "amount_asc")  return (Number(a.total) || 0) - (Number(b.total) || 0);
    if (sortBy === "name_asc" || sortBy === "name_desc") {
      const nameA = customers.find((x) => x.id === a.customerId)?.name || "";
      const nameB = customers.find((x) => x.id === b.customerId)?.name || "";
      return sortBy === "name_asc" ? nameA.localeCompare(nameB) : nameB.localeCompare(nameA);
    }
    return 0;
  });

  const hasActiveFilters = dateFilter !== "all" || statusFilter !== "all" || sortBy !== "date_desc";
  const resetFilters = () => { setDateFilter("all"); setStatusFilter("all"); setSortBy("date_desc"); setQ(""); };

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const paginated = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const startRow  = sorted.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endRow    = Math.min(page * PAGE_SIZE, sorted.length);

  const order = orders.find((o) => o.id === selected);

  const editOrder = (id) => {
    const o = orders.find((x) => x.id === id);
    if (!o) return;
    setDraftOrder(id);
    if (o.tableId) setCurrentTable(o.tableId);
    navigate("/pos");
  };

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)] bg-[#FAF3E0] text-[#2B2118] select-none">
      {/* ── Fixed top section ─────────────────────────────────── */}
      <div className="px-6 pt-6 pb-3 shrink-0 max-w-6xl w-full mx-auto space-y-3">

        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-[#6F4E37] tracking-tight">Orders</h1>
            <p className="text-xs text-[#6F4E37]/60 mt-0.5 font-medium">
              {sorted.length} of {orders.length} orders{hasActiveFilters ? " (filtered)" : ""}
            </p>
          </div>
          <div className="relative w-64">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
            <Input
              placeholder="Search by order # or customer…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="pl-9 bg-[#FAF3E0] text-[#2B2118] border-[#6F4E37]/30 focus:border-[#6F4E37] focus:bg-white rounded-xl"
            />
          </div>
        </div>

        {/* ── Filter & Sort Bar ───────────────────────────────────── */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Date Filter */}
          <div className="flex items-center gap-1 bg-white border border-[#6F4E37]/20 rounded-xl p-1">
            {[
              { key: "all", label: "All Time" },
              { key: "today", label: "Today" },
              { key: "week", label: "This Week" },
              { key: "month", label: "This Month" },
            ].map(({ key, label }) => (
              <button
                key={key}
                onClick={() => setDateFilter(key)}
                className={`px-3 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  dateFilter === key
                    ? "bg-[#6F4E37] text-white shadow-sm"
                    : "text-[#6F4E37]/60 hover:text-[#6F4E37] hover:bg-[#FAF3E0]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-[11px] font-bold bg-white border border-[#6F4E37]/20 rounded-xl px-3 py-2 text-[#6F4E37] cursor-pointer focus:outline-none focus:ring-1 focus:ring-[#6F4E37]/30"
          >
            <option value="all">All Statuses</option>
            <option value="Paid">Paid</option>
            <option value="Draft">Draft</option>
            <option value="Cancelled">Cancelled</option>
          </select>

          {/* Sort By */}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="text-[11px] font-bold bg-white border border-[#6F4E37]/20 rounded-xl px-3 py-2 text-[#6F4E37] cursor-pointer focus:outline-none focus:ring-1 focus:ring-[#6F4E37]/30"
          >
            <option value="date_desc">Date: Newest First</option>
            <option value="date_asc">Date: Oldest First</option>
            <option value="name_asc">Customer: A → Z</option>
            <option value="name_desc">Customer: Z → A</option>
            <option value="amount_desc">Amount: High → Low</option>
            <option value="amount_asc">Amount: Low → High</option>
          </select>

          {/* Reset Button — only when filters active */}
          {hasActiveFilters && (
            <button
              onClick={resetFilters}
              className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 text-[11px] font-bold hover:bg-rose-100 cursor-pointer transition"
            >
              <X className="w-3 h-3" /> Reset Filters
            </button>
          )}
        </div>

        {/* Legend */}
        <div className="flex items-center gap-4 text-[11px] font-semibold text-[#6F4E37]/70 bg-white border border-[#6F4E37]/15 rounded-2xl px-4 py-2.5 w-fit shadow-sm">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-slate-400" />To Cook
          </div>
          <div className="flex items-center gap-1.5">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 bg-amber-500" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500" />
            </span>
            Preparing (live timer)
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />Ready for Pickup
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#6F4E37]/30" />Not yet sent to kitchen
          </div>
        </div>
      </div>

      {/* ── Scrollable card fills remaining height ──────────────── */}
      <div className="flex-1 min-h-0 px-6 pb-6 max-w-6xl w-full mx-auto">
        <Card className="bg-white border border-[#6F4E37]/25 rounded-3xl overflow-hidden shadow-md h-full flex flex-col">
          {/* Table — scrolls inside the card */}
          <div className="flex-1 overflow-auto min-h-0">
            <table className="w-full text-sm">
            <thead className="bg-[#FAF3E0] border-b border-[#6F4E37]/20">
              <tr>
                <th className="p-3 text-left font-bold text-[#6F4E37]/80">Date</th>
                <th className="p-3 text-left font-bold text-[#6F4E37]/80">Order</th>
                <th className="p-3 text-left font-bold text-[#6F4E37]/80">Table</th>
                <th className="p-3 text-left font-bold text-[#6F4E37]/80">Customer</th>
                <th className="p-3 text-right font-bold text-[#6F4E37]/80">Amount</th>
                <th className="p-3 text-left font-bold text-[#6F4E37]/80">Status</th>
                <th className="p-3 text-left font-bold text-[#6F4E37]/80 flex items-center gap-1">
                  <ChefHat className="w-3.5 h-3.5 text-[#6F4E37]/60" /> Kitchen
                </th>
              </tr>
            </thead>
            <tbody>
              {paginated.map((o) => {
                const c = customers.find((x) => x.id === o.customerId);
                const t = useStore.getState().tables.find((x) => x.id === o.tableId);

                let dateStr = "-";
                try {
                  if (o.createdAt) {
                    const d = new Date(o.createdAt);
                    if (!isNaN(d.getTime())) dateStr = format(d, "M/d HH:mm");
                  }
                } catch (e) {}

                const orderNum = o.number || (o.id ? o.id.toString().slice(0, 6) : "NEW");
                const totalAmt = (
                  typeof o.total === "number" ? o.total : parseFloat(o.total) || 0
                ).toFixed(2);

                return (
                  <tr
                    key={o.id || Math.random()}
                    className="border-b border-[#6F4E37]/10 last:border-0 hover:bg-[#FAF3E0]/20 transition-all duration-200 cursor-pointer"
                    onClick={() => o.id && setSelected(o.id)}
                  >
                    <td className="p-3 text-[#6F4E37]/80 text-xs">{dateStr}</td>
                    <td className="p-3 font-mono font-bold text-[#6F4E37]">#{orderNum}</td>
                    <td className="p-3 font-bold text-[#6F4E37]">
                      {o.orderType === "TAKEAWAY"
                        ? <span className="text-amber-600">🥡 Takeaway</span>
                        : t ? `T-${t.number}` : "-"}
                    </td>
                    <td className="p-3 text-[#2B2118] font-semibold">{c?.name ?? "-"}</td>
                    <td className="p-3 text-right font-extrabold text-[#6F4E37]">₹{totalAmt}</td>

                    {/* Billing status */}
                    <td className="p-3">
                      <Badge
                        className={`rounded-full px-2 py-0.5 text-xs font-bold border ${
                          o.status === "Paid"
                            ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-600"
                            : o.status === "Draft"
                            ? "bg-[#6F4E37]/10 border-[#6F4E37]/30 text-[#6F4E37]"
                            : "bg-rose-500/10 border-rose-500/30 text-rose-500"
                        }`}
                      >
                        {o.status || "Unknown"}
                      </Badge>
                    </td>

                    {/* Kitchen status */}
                    <td className="p-3">
                      {o.sentToKitchen ? (
                        <KitchenBadge orderId={o.id} />
                      ) : (
                        <span className="text-[11px] text-[#6F4E37]/35 font-semibold italic">
                          — not sent
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {!paginated.length && (
                <tr>
                  <td colSpan={7} className="p-10 text-center text-zinc-500 font-semibold">
                    {q ? "No orders match your search." : "No orders yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>

          {/* ── Pagination bar — always pinned to bottom of card ── */}
          <div className="shrink-0 flex items-center justify-between px-4 py-3 border-t border-[#6F4E37]/15 bg-[#FAF3E0]/40">
            <span className="text-xs font-semibold text-[#6F4E37]/70">
              {sorted.length === 0
                ? "No records"
                : <><span className="font-extrabold text-[#6F4E37]">Showing {startRow}–{endRow}</span>{" "}of{" "}
                   <span className="font-extrabold text-[#6F4E37]">{sorted.length}</span> orders</>
              }
            </span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="px-3 py-1.5 text-xs font-bold rounded-xl border border-[#6F4E37]/25 bg-white text-[#6F4E37] hover:bg-[#6F4E37]/10 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
              >
                ← Prev
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .filter((p) => p === 1 || p === totalPages || Math.abs(p - page) <= 1)
                .reduce((acc, p, idx, arr) => {
                  if (idx > 0 && p - arr[idx - 1] > 1) acc.push('...');
                  acc.push(p);
                  return acc;
                }, [])
                .map((p, i) =>
                  p === '...' ? (
                    <span key={`dots-${i}`} className="px-1 text-xs text-[#6F4E37]/50">…</span>
                  ) : (
                    <button
                      key={p}
                      onClick={() => setPage(p)}
                      className={`w-8 h-8 text-xs font-bold rounded-xl border transition cursor-pointer ${
                        page === p
                          ? 'bg-[#6F4E37] text-white border-[#6F4E37] shadow-sm'
                          : 'bg-white text-[#6F4E37] border-[#6F4E37]/25 hover:bg-[#6F4E37]/10'
                      }`}
                    >
                      {p}
                    </button>
                  )
                )}
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="px-3 py-1.5 text-xs font-bold rounded-xl border border-[#6F4E37]/25 bg-white text-[#6F4E37] hover:bg-[#6F4E37]/10 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
              >
                Next →
              </button>
            </div>
          </div>
        </Card>
      </div>

      {/* Order Detail Modal */}
      <Dialog open={!!order} onOpenChange={(v) => !v && setSelected(null)}>
        <DialogContent className="bg-white border border-[#6F4E37]/30 text-[#2B2118] max-w-md rounded-3xl">
          <DialogHeader>
            <DialogTitle className="text-[#6F4E37] font-extrabold text-lg">
              Order #{order?.number || (order?.id ? order.id.toString().slice(0, 6) : "NEW")}
            </DialogTitle>
          </DialogHeader>

          {order && (
            <div className="space-y-3 py-2 text-sm text-[#6F4E37]/80">
              {/* Meta */}
              <div className="grid grid-cols-2 gap-2">
                <div className="bg-[#FAF3E0]/50 rounded-xl px-3 py-2 border border-[#6F4E37]/10">
                  <div className="text-[10px] uppercase tracking-wider font-bold text-[#6F4E37]/50 mb-0.5">Date</div>
                  <div className="font-bold text-[#2B2118] text-xs">
                    {(() => {
                      try {
                        if (order.createdAt) {
                          const d = new Date(order.createdAt);
                          if (!isNaN(d.getTime())) return format(d, "M/d HH:mm");
                        }
                      } catch (e) {}
                      return "-";
                    })()}
                  </div>
                </div>
                <div className="bg-[#FAF3E0]/50 rounded-xl px-3 py-2 border border-[#6F4E37]/10">
                  <div className="text-[10px] uppercase tracking-wider font-bold text-[#6F4E37]/50 mb-0.5">Customer</div>
                  <div className="font-bold text-[#2B2118] text-xs">
                    {customers.find((c) => c.id === order.customerId)?.name ?? "Walk-in"}
                  </div>
                </div>
                <div className="bg-[#FAF3E0]/50 rounded-xl px-3 py-2 border border-[#6F4E37]/10">
                  <div className="text-[10px] uppercase tracking-wider font-bold text-[#6F4E37]/50 mb-0.5">Amount</div>
                  <div className="font-extrabold text-[#6F4E37] text-sm">
                    ₹{(typeof order.total === "number" ? order.total : parseFloat(order.total) || 0).toFixed(2)}
                  </div>
                </div>
                <div className="bg-[#FAF3E0]/50 rounded-xl px-3 py-2 border border-[#6F4E37]/10">
                  <div className="text-[10px] uppercase tracking-wider font-bold text-[#6F4E37]/50 mb-0.5">Billing</div>
                  <Badge
                    className={`rounded-full px-2 py-0.5 text-xs font-bold border ${
                      order.status === "Paid"
                        ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-600"
                        : order.status === "Draft"
                        ? "bg-[#6F4E37]/10 border-[#6F4E37]/30 text-[#6F4E37]"
                        : "bg-rose-500/10 border-rose-500/30 text-rose-500"
                    }`}
                  >
                    {order.status || "Unknown"}
                  </Badge>
                </div>

                {order.status === "Paid" && (
                  <div className="bg-[#FAF3E0]/50 rounded-xl px-3 py-2 border border-[#6F4E37]/10 col-span-2 flex justify-between items-center">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider font-bold text-[#6F4E37]/50">Payment Method</div>
                      <div className="font-bold text-[#2B2118] text-xs">
                        {paymentMethods.find((p) => p.id === order.paymentMethodId)?.name || order.paymentMethod || "Paid"}
                        {order.paymentRef ? ` (Ref: ${order.paymentRef})` : ""}
                      </div>
                    </div>
                    <span className="text-xs font-bold text-emerald-600 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
                      ✓ Settled
                    </span>
                  </div>
                )}
              </div>

              {/* Kitchen detail panel */}
              {order.sentToKitchen && (
                <KitchenDetailPanel
                  orderId={order.id}
                  lines={order.lines || []}
                  products={products}
                />
              )}

              {/* Items list */}
              <div>
                <div className="font-bold text-[#6F4E37] text-xs uppercase tracking-wider mb-2">
                  Items
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {(order.lines || []).map((l) => {
                    const p = products.find((x) => x.id === l.productId);
                    const lineQty = typeof l.qty === "number" ? l.qty : parseFloat(l.qty) || 0;
                    const linePrice = typeof l.unitPrice === "number" ? l.unitPrice : parseFloat(l.unitPrice) || 0;
                    return (
                      <div
                        key={l.productId || Math.random()}
                        className="flex justify-between bg-[#FAF3E0]/40 p-2.5 rounded-xl border border-[#6F4E37]/10"
                      >
                        <span className="text-[#2B2118] font-semibold text-xs">
                          {p?.name || "Unknown Product"}{" "}
                          <span className="text-[#6F4E37] font-bold">× {lineQty}</span>
                        </span>
                        <span className="font-bold text-[#2B2118] text-xs">
                          ₹{(lineQty * linePrice).toFixed(2)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {order?.status === "Draft" && (
            <DialogFooter className="flex gap-2">
              <Button
                variant="destructive"
                onClick={() => {
                  deleteOrder(order.id);
                  setSelected(null);
                }}
                className="bg-red-500/10 hover:bg-red-500/20 text-red-500 border border-red-500/25 flex-1 font-bold cursor-pointer rounded-xl py-2"
              >
                <Trash2 className="w-4 h-4 mr-1 inline" /> Delete
              </Button>
              <Button
                onClick={() => editOrder(order.id)}
                className="bg-[#6F4E37] hover:bg-[#6F4E37]/90 text-white flex-1 font-bold cursor-pointer rounded-xl py-2"
              >
                <Edit className="w-4 h-4 mr-1 inline" /> Edit Order
              </Button>
            </DialogFooter>
          )}

          {order?.status === "Paid" && (
            <DialogFooter className="flex gap-2">
              <Button
                onClick={() => handlePrintOrder(order)}
                className="bg-[#6F4E37] hover:bg-[#5A3A1A] text-white flex-1 font-bold cursor-pointer rounded-xl py-2"
              >
                <Printer className="w-4 h-4 mr-1.5 inline" /> Print Bill
              </Button>
              <Button
                onClick={() => handleDownloadPdf(order)}
                variant="outline"
                className="border-[#6F4E37]/30 text-[#6F4E37] hover:bg-[#FAF3E0] flex-1 font-bold cursor-pointer rounded-xl py-2"
              >
                <Download className="w-4 h-4 mr-1.5 inline" /> Download PDF
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>

      {/* Printable thermal receipt portal */}
      {printOrder && typeof document !== "undefined" && createPortal(
        <ReceiptPrint
          order={printOrder}
          customer={customers.find((c) => c.id === printOrder.customerId)}
          table={tables.find((t) => t.id === printOrder.tableId)}
          paymentMethodName={paymentMethods.find((p) => p.id === printOrder.paymentMethodId)?.name || printOrder.paymentMethod || "Paid"}
          paymentRef={printOrder.paymentRef}
          products={products}
        />,
        document.body
      )}
    </div>
  );
}
