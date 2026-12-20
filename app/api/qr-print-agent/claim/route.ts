import { createClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    // Verify print agent token
    const authHeader = request.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7)
      : "";

    const expectedToken = process.env.AGENT_API_TOKEN;

    if (!expectedToken || !token) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    const tokenBuffer = Buffer.from(token);
    const expectedBuffer = Buffer.from(expectedToken);

    if (
      tokenBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(tokenBuffer, expectedBuffer)
    ) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    // Supabase connection
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { success: false, error: "Server configuration error" },
        { status: 503 }
      );
    }

    const supabase = createClient(
      supabaseUrl,
      serviceRoleKey,
      {
        auth: {
          persistSession: false,
        },
      }
    );

    // Claim next print job
    const { data, error } = await supabase.rpc(
      "claim_qr_print_job"
    );

    if (error) {
      throw error;
    }

    if (!data || !data.job) {
      return NextResponse.json({
        success: true,
        job: null,
      });
    }

    // Generate secure download URLs for every file
    const files = data.job.files;

    if (!Array.isArray(files) || files.length === 0) {
      throw new Error("No print files found in job");
    }

    const signedFiles = await Promise.all(
      files.map(async (file: {
        storage_path: string;
        [key: string]: unknown;
      }) => {
        const { data: signedData, error: signedError } =
          await supabase.storage
            .from("qr-print-files")
            .createSignedUrl(file.storage_path, 300);

        if (signedError || !signedData?.signedUrl) {
          throw signedError || new Error("Could not create download URL");
        }

        return {
          ...file,
          download_url: signedData.signedUrl,
        };
      })
    );

    return NextResponse.json({
      success: true,
      job: {
        ...data.job,
        files: signedFiles,
      },
    });

  } catch (error) {
    console.error("Print agent claim error:", error);

    return NextResponse.json(
      {
        success: false,
        error: "Could not claim print job",
      },
      { status: 500 }
    );
  }
}
