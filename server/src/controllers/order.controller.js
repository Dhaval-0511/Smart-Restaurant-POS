import * as orderService from '../services/order.service.js';
import * as kitchenService from '../services/kitchen.service.js';
import { successResponse, errorResponse, paginatedResponse } from '../utils/response.util.js';
import { sendReceiptEmail } from '../services/email.service.js';
import { deductStockForOrder } from '../services/inventory.service.js';
import { logAuditAction } from '../services/audit.service.js';
import prisma from '../config/database.js';
import { emitEvent } from '../config/socket.js';

export const createOrder = async (req, res) => {
  try {
    const order = await orderService.createOrder(req.body);

    // Bug-4 fix: batch-fetch all products in one query instead of N individual lookups
    const productIds = req.body.items.map((i) => i.productId).filter(Boolean);
    const kdsProducts = await prisma.product.findMany({
      where: { id: { in: productIds }, showInKds: true },
      select: { id: true },
    });
    const kdsProductIdSet = new Set(kdsProducts.map((p) => p.id));

    let hasKitchenOrder = false;
    for (const oi of order.orderItems) {
      if (oi.productId && kdsProductIdSet.has(oi.productId)) {
        await kitchenService.createKitchenOrder(
          order.id,
          oi.id,
          oi.productId
        );
        hasKitchenOrder = true;
      }
    }

    if (hasKitchenOrder) {
      emitEvent('kds:ticket-created', { orderId: order.id });
    }

    return successResponse(res, order, 'Order created successfully', 201);
  } catch (error) {
    return errorResponse(res, error.message, 400, error);
  }
};

export const getOrderById = async (req, res) => {
  try {
    const { id } = req.params;
    const order = await orderService.getOrderById(id);
    return successResponse(res, order, 'Order retrieved successfully');
  } catch (error) {
    return errorResponse(res, error.message, 404, error);
  }
};

export const getAllOrders = async (req, res) => {
  try {
    const { limit = 200, page = 1 } = req.query;
    const { orders, total } = await orderService.getAllOrders(limit, page);
    return paginatedResponse(res, orders, total, page, limit, 'Orders retrieved successfully');
  } catch (error) {
    return errorResponse(res, error.message, 500, error);
  }
};

export const getOrdersBySession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { limit = 50, page = 1 } = req.query;
    const { orders, total } = await orderService.getOrdersBySession(sessionId, limit, page);
    return paginatedResponse(res, orders, total, page, limit, 'Orders retrieved successfully');
  } catch (error) {
    return errorResponse(res, error.message, 500, error);
  }
};

export const updateOrderStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, paymentMethod, paymentReference, discountAmount, couponId } = req.body;
    const order = await orderService.updateOrderStatus(id, status, {
      paymentMethod,
      paymentReference,
      discountAmount,
      couponId,
    });

    // Auto-send receipt if order is paid and customer has an email
    if (status === 'PAID') {
      // Fire-and-forget: auto-deduct ingredient stock based on recipes
      deductStockForOrder(id, req.userId).catch((err) =>
        console.error('Stock deduction failed (non-blocking):', err)
      );

      // X-3: Log order payment as audit event
      logAuditAction(req.userId, 'ORDER_PAID', { orderId: id, paymentMethod }, req);

      prisma.order.findUnique({
        where: { id },
        include: {
          customer: true,
          table: true,
          orderItems: {
            include: { product: { select: { id: true, name: true, price: true } } },
          },
        },
      }).then(async (fullOrder) => {
        if (fullOrder && fullOrder.customer?.email) {
          const items = fullOrder.orderItems.map((oi) => ({
            name: oi.product?.name || 'Item',
            qty: Number(oi.quantity),
            unitPrice: Number(oi.unitPrice),
          }));
          const tableNumber = fullOrder.table?.tableNumber
            ? fullOrder.table.tableNumber.replace(/\D/g, '') || fullOrder.table.tableNumber
            : null;

          await sendReceiptEmail({
            to: fullOrder.customer.email,
            customerName: fullOrder.customer.name || 'Customer',
            orderNumber: fullOrder.orderNumber,
            tableNumber,
            items,
            subtotal: Number(fullOrder.subtotal),
            tax: Number(fullOrder.taxAmount),
            discount: Number(fullOrder.discountAmount),
            total: Number(fullOrder.total),
            paymentMethod: fullOrder.paymentMethod || 'Cash',
            paidAt: fullOrder.updatedAt,
          });
          console.log(`Auto-receipt sent to ${fullOrder.customer.email}`);
        }
      }).catch(err => console.error("Auto email failed:", err));
    }

    if (status === 'CANCELLED') {
      logAuditAction(req.userId, 'ORDER_CANCELLED', { orderId: id }, req);
    }

    return successResponse(res, order, 'Order status updated successfully');
  } catch (error) {
    return errorResponse(res, error.message, 400, error);
  }
};

export const addItemToOrder = async (req, res) => {
  try {
    const { id } = req.params;
    // Accept either a single item { productId, quantity } or a batch { items: [...] }
    const items = req.body.items
      ? req.body.items
      : [{ productId: req.body.productId, quantity: req.body.quantity ?? 1 }];

    // Batch-fetch which of the items need KDS tickets (single query, not N queries)
    const itemProductIds = items.map((i) => i.productId).filter(Boolean);
    const kdsItemProducts = await prisma.product.findMany({
      where: { id: { in: itemProductIds }, showInKds: true },
      select: { id: true },
    });
    const kdsItemSet = new Set(kdsItemProducts.map((p) => p.id));

    // Add each item and collect results
    const addedItems = [];
    for (const item of items) {
      const result = await orderService.addItemToOrder(id, item.productId, item.quantity ?? 1);
      addedItems.push(result);

      // Create a KitchenOrder ticket for this item if the product is shown on KDS
      if (item.productId && kdsItemSet.has(item.productId)) {
        try {
          await kitchenService.createKitchenOrder(id, result.orderItem.id, item.productId);
        } catch (kitchenErr) {
          // Non-fatal: log but don't fail the whole request
          console.error('Failed to create KDS ticket for appended item:', kitchenErr.message);
        }
      }
    }

    // Emit KDS refresh event so kitchen display updates in real-time
    emitEvent('kds:ticket-created', { orderId: id });

    return successResponse(res, { orderId: id, addedItems }, 'Item(s) added to order successfully', 201);
  } catch (error) {
    return errorResponse(res, error.message, 400, error);
  }
};

export const removeItemFromOrder = async (req, res) => {
  try {
    const { orderItemId } = req.params;
    const result = await orderService.removeItemFromOrder(orderItemId);
    return successResponse(res, result, 'Item removed from order successfully');
  } catch (error) {
    return errorResponse(res, error.message, 400, error);
  }
};

export const applyDiscount = async (req, res) => {
  try {
    const { id } = req.params;
    const { discountAmount } = req.body;
    const order = await orderService.applyDiscount(id, discountAmount);
    return successResponse(res, order, 'Discount applied successfully');
  } catch (error) {
    return errorResponse(res, error.message, 400, error);
  }
};

export const sendReceipt = async (req, res) => {
  try {
    const { id } = req.params;
    const { email } = req.body; // optional override email

    // Fetch full order with all relations
    const order = await prisma.order.findUnique({
      where: { id },
      include: {
        customer: true,
        table: true,
        orderItems: {
          include: {
            product: { select: { id: true, name: true, price: true } },
          },
        },
      },
    });

    if (!order) {
      return errorResponse(res, 'Order not found', 404);
    }

    const toEmail = email || order.customer?.email;
    if (!toEmail) {
      return errorResponse(res, 'No email address available for this customer', 400);
    }

    const items = order.orderItems.map((oi) => ({
      name: oi.product?.name || 'Item',
      qty: Number(oi.quantity),
      unitPrice: Number(oi.unitPrice),
    }));

    const tableNumber = order.table?.tableNumber
      ? order.table.tableNumber.replace(/\D/g, '') || order.table.tableNumber
      : null;

    await sendReceiptEmail({
      to: toEmail,
      customerName: order.customer?.name || 'Customer',
      orderNumber: order.orderNumber,
      tableNumber,
      items,
      subtotal: Number(order.subtotal),
      tax: Number(order.taxAmount),
      discount: Number(order.discountAmount),
      total: Number(order.total),
      paymentMethod: order.paymentMethod || 'Cash',
      paidAt: order.updatedAt,
    });

    return successResponse(res, { sent: true, to: toEmail }, 'Receipt sent successfully');
  } catch (error) {
    console.error('sendReceipt error:', error);
    return errorResponse(res, error.message || 'Failed to send receipt', 500, error);
  }
};
