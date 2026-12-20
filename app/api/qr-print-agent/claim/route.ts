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
    const supabase = createClient(url, key, {
      auth: { persistSession: false },
    });

    const { data, error } = await supabase.rpc(
      "claim_qr_print_job"
    );

    if (error) throw error;

    if (!data?.job) {
      return NextResponse.json({
        success: true,
        job: null,
      });
    }

    const { data: signed, error: signedError } =
      await supabase.storage
        .from("qr-print-files")
        .createSignedUrl(data.job.storage_path, 300);

    if (signedError || !signed?.signedUrl) {
      throw signedError || new Error("Could not create download link");
    }

    return NextResponse.json({
      success: true,
      job: {
        ...data.job,
        download_url: signed.signedUrl,
      },
    });
  } catch (error) {
    console.error("Print agent claim error:", error);

    return NextResponse.json(
      { error: "Could not retrieve print job." },
      { status: 500 }
    );
  }
}
