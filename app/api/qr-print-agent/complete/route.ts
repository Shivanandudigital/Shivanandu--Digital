import { createClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

function validAgent(request: NextRequest) {
  const expected = process.env.AGENT_API_TOKEN;
  const received = request.headers.get("authorization") || "";

  if (!expected || !received.startsWith("Bearer ")) {
    return false;
  }

  const supplied = Buffer.from(received.slice(7));
  const secret = Buffer.from(expected);

  return (
    supplied.length === secret.length &&
    timingSafeEqual(supplied, secret)
  );
}

export async function POST(request: NextRequest) {
  if (!validAgent(request)) {
    return NextResponse.json(
      { error: "Unauthorized agent." },
      { status: 401 }
    );
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    return NextResponse.json(
      { error: "Print service is not configured." },
      { status: 503 }
    );
  }

  try {
    const body = await request.json() as {
      orderId?: string;
      success?: boolean;
      errorMessage?: string;
    };

    if (
      !body.orderId ||
      typeof body.success !== "boolean"
    ) {
      return NextResponse.json(
        { error: "Invalid completion details." },
        { status: 400 }
      );
    }

    const supabase = createClient(url, key, {
      auth: { persistSession: false },
    });

    const { data, error } = await supabase.rpc(
      "complete_qr_print_job",
      {
        p_order_id: body.orderId,
        p_success: body.success,
        p_error_message: body.errorMessage || null,
      }
    );

    if (error) {
      console.error("Print completion error:", error);

      return NextResponse.json(
        { error: "Could not update print status." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      result: data,
    });
  } catch (error) {
    console.error("Print agent completion error:", error);

    return NextResponse.json(
      { error: "Invalid completion request." },
      { status: 500 }
    );
  }
}
