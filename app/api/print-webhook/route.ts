import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createHmac, timingSafeEqual } from "crypto";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

    if (!supabaseUrl || !serviceRoleKey || !webhookSecret) {
      console.error("QR webhook configuration missing");

      return NextResponse.json(
        { success: false, error: "Server configuration missing" },
        { status: 500 }
      );
    }

    // Read the original raw request body for signature verification.
    const rawBody = await request.text();

    const receivedSignature =
      request.headers.get("x-razorpay-signature");

    if (!receivedSignature) {
      return NextResponse.json(
        { success: false, error: "Webhook signature missing" },
        { status: 400 }
      );
    }

    const expectedSignature = createHmac("sha256", webhookSecret)
      .update(rawBody)
      .digest("hex");

    const receivedBuffer = Buffer.from(receivedSignature, "hex");
    const expectedBuffer = Buffer.from(expectedSignature, "hex");

    if (
      receivedBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(receivedBuffer, expectedBuffer)
    ) {
      console.error("QR webhook signature invalid");

      return NextResponse.json(
        { success: false, error: "Invalid webhook signature" },
        { status: 400 }
      );
    }

    const event = JSON.parse(rawBody);

    // Only process captured payments.
    if (event.event !== "payment.captured") {
      return NextResponse.json({
        success: true,
        message: "Event ignored",
      });
    }

    const payment = event.payload?.payment?.entity;

    const razorpayOrderId = payment?.order_id;
    const razorpayPaymentId = payment?.id;

    if (!razorpayOrderId || !razorpayPaymentId) {
      return NextResponse.json(
        { success: false, error: "Payment details missing" },
        { status: 400 }
      );
    }

    const supabase = createClient(
      supabaseUrl,
      serviceRoleKey,
      { auth: { persistSession: false } }
    );

    // Find the matching QR print order.
    const { data: order, error: orderError } = await supabase
      .from("qr_print_orders")
      .select("order_id")
      .eq("razorpay_order_id", razorpayOrderId)
      .maybeSingle();

    if (orderError) {
      console.error("QR webhook order lookup error:", orderError);

      return NextResponse.json(
        { success: false, error: "Could not find print order" },
        { status: 500 }
      );
    }

    if (!order) {
      console.error("QR webhook order not found:", razorpayOrderId);

      return NextResponse.json(
        { success: false, error: "Print order not found" },
        { status: 404 }
      );
    }

    // The database RPC handles duplicate payment notifications safely.
    const { data, error } = await supabase.rpc(
      "complete_qr_print_payment",
      {
        p_order_id: order.order_id,
        p_razorpay_order_id: razorpayOrderId,
        p_razorpay_payment_id: razorpayPaymentId,
      }
    );

    if (error) {
      console.error("QR webhook payment update error:", error);

      return NextResponse.json(
        { success: false, error: "Could not update payment" },
        { status: 500 }
      );
    }

    if (!data?.success) {
      console.error("QR webhook payment rejected:", data);

      return NextResponse.json(
        {
          success: false,
          error: data?.message || "Payment verification failed",
        },
        { status: 400 }
      );
    }

    console.log("QR print payment verified by webhook:", order.order_id);

    return NextResponse.json({
      success: true,
      message: "Payment verified and print job queued",
      orderId: order.order_id,
    });
  } catch (error) {
    console.error("QR print webhook error:", error);

    return NextResponse.json(
      { success: false, error: "Webhook processing failed" },
      { status: 500 }
    );
  }
}