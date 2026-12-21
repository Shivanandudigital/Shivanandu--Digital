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
      console.error("QR_VERIFY_CONFIG_MISSING");

      return NextResponse.json(
        { success: false, error: "Server configuration missing", errorCode: "CONFIG_MISSING" },
        { status: 500 }
      );
    }

    let body: any;

    try {
      body = await request.json();
    } catch {
      console.error("QR_VERIFY_INVALID_JSON");

      return NextResponse.json(
        { success: false, error: "Invalid request data", errorCode: "INVALID_JSON" },
        { status: 400 }
      );
    }

    const orderId = body?.orderId;
    const razorpayOrderId = body?.razorpay_order_id;
    const razorpayPaymentId = body?.razorpay_payment_id;
    const razorpaySignature = body?.razorpay_signature;

    if (
      typeof orderId !== "string" ||
      typeof razorpayOrderId !== "string" ||
      typeof razorpayPaymentId !== "string" ||
      typeof razorpaySignature !== "string" ||
      !orderId ||
      !razorpayOrderId ||
      !razorpayPaymentId ||
      !razorpaySignature
    ) {
      console.error("QR_VERIFY_PAYMENT_FIELDS_MISSING", {
        orderIdPresent: !!orderId,
        razorpayOrderIdPresent: !!razorpayOrderId,
        razorpayPaymentIdPresent: !!razorpayPaymentId,
        signaturePresent: !!razorpaySignature,
      });

      return NextResponse.json(
        { success: false, error: "Payment details missing", errorCode: "PAYMENT_FIELDS_MISSING" },
        { status: 400 }
      );
    }

    const expectedSignature = createHmac("sha256", razorpaySecret)
      .update(`${razorpayOrderId}|${razorpayPaymentId}`)
      .digest("hex");

    if (!/^[a-fA-F0-9]{64}$/.test(razorpaySignature)) {
      console.error("QR_VERIFY_SIGNATURE_FORMAT_INVALID");

      return NextResponse.json(
        { success: false, error: "Invalid payment signature format", errorCode: "SIGNATURE_FORMAT_INVALID" },
        { status: 400 }
      );
    }

    const receivedBuffer = Buffer.from(razorpaySignature, "hex");
    const expectedBuffer = Buffer.from(expectedSignature, "hex");

    if (
      receivedBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(receivedBuffer, expectedBuffer)
    ) {
      console.error("QR_VERIFY_SIGNATURE_MISMATCH", {
        orderId,
        razorpayOrderId,
      });

      return NextResponse.json(
        { success: false, error: "Invalid payment signature", errorCode: "SIGNATURE_INVALID" },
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
      console.error("QR_VERIFY_DATABASE_RPC_ERROR", {
        orderId,
        message: error.message,
        code: error.code,
      });

      return NextResponse.json(
        { success: false, error: "Could not update payment", errorCode: "DATABASE_RPC_ERROR" },
        { status: 500 }
      );
    }

    if (!data?.success) {
      console.error("QR_VERIFY_DATABASE_REJECTED", {
        orderId,
        razorpayOrderId,
        result: data,
      });

      return NextResponse.json(
        {
          success: false,
          error: data?.message || "Payment verification failed",
          errorCode: "DATABASE_REJECTED",
        },
        { status: 400 }
      );
    }

    console.log("QR_VERIFY_SUCCESS", { orderId });

    return NextResponse.json({
      success: true,
      message: "Payment verified. Print job queued.",
      orderId,
    });
  } catch (error) {
    console.error("QR_VERIFY_UNEXPECTED_ERROR", error);

    return NextResponse.json(
      { success: false, error: "Payment verification failed", errorCode: "UNEXPECTED_ERROR" },
      { status: 500 }
    );
  }
}
