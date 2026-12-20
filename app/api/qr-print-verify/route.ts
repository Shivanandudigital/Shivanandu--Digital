import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createHmac, timingSafeEqual } from "crypto";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const razorpaySecret = process.env.RAZORPAY_KEY_SECRET;

    if (!supabaseUrl || !serviceRoleKey || !razorpaySecret) {
      return NextResponse.json(
        { success: false, error: "Server configuration missing" },
        { status: 500 }
      );
    }

    const body = await request.json();

    const orderId = body.orderId;
    const razorpayOrderId = body.razorpay_order_id;
    const razorpayPaymentId = body.razorpay_payment_id;
    const razorpaySignature = body.razorpay_signature;

    if (
      !orderId ||
      !razorpayOrderId ||
      !razorpayPaymentId ||
      !razorpaySignature
    ) {
      return NextResponse.json(
        { success: false, error: "Payment details missing" },
        { status: 400 }
      );
    }

    const expectedSignature = createHmac("sha256", razorpaySecret)
      .update(`${razorpayOrderId}|${razorpayPaymentId}`)
      .digest("hex");

    const receivedBuffer = Buffer.from(razorpaySignature, "hex");
    const expectedBuffer = Buffer.from(expectedSignature, "hex");

    if (
      receivedBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(receivedBuffer, expectedBuffer)
    ) {
      return NextResponse.json(
        { success: false, error: "Invalid payment signature" },
        { status: 400 }
      );
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    const { data, error } = await supabase.rpc(
      "complete_qr_print_payment",
      {
        p_order_id: orderId,
        p_razorpay_order_id: razorpayOrderId,
        p_razorpay_payment_id: razorpayPaymentId,
      }
    );

    if (error) {
      console.error("Payment verification database error:", error);
      return NextResponse.json(
        { success: false, error: "Could not update payment" },
        { status: 500 }
      );
    }

    if (!data?.success) {
      return NextResponse.json(
        { success: false, error: data?.message || "Payment verification failed" },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Payment verified. Print job queued.",
      orderId,
    });
  } catch (error) {
    console.error("QR payment verification error:", error);

    return NextResponse.json(
      { success: false, error: "Payment verification failed" },
      { status: 500 }
    );
  }
}
