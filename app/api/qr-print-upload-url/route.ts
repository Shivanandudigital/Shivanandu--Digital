import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "crypto";

export const runtime = "nodejs";

const BUCKET = "qr-print-files";
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const MAX_FILES = 10;

const ALLOWED_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
];

export async function POST(request: NextRequest) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: "Server configuration missing" },
        { status: 500 }
      );
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    const body = await request.json();
    const files = body.files;

    if (
      !Array.isArray(files) ||
      files.length < 1 ||
      files.length > MAX_FILES
    ) {
      return NextResponse.json(
        { error: "Upload between 1 and 10 files" },
        { status: 400 }
      );
    }

    const orderId = `QR-${randomUUID()}`;
    const uploads = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];

      if (
        !file ||
        typeof file.name !== "string" ||
        typeof file.size !== "number" ||
        typeof file.type !== "string"
      ) {
        throw new Error("Invalid file information");
      }

      if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
        throw new Error(
          `${file.name}: File must be between 1 byte and 20 MB`
        );
      }

      const extension =
        file.name.split(".").pop()?.toLowerCase() || "";

      let mimeType = file.type.toLowerCase();

      if (extension === "pdf" && (
        mimeType === "application/pdf" || mimeType === ""
      )) {
        mimeType = "application/pdf";
      } else if (
        ["jpg", "jpeg"].includes(extension) &&
        ["image/jpeg", "image/jpg", ""].includes(mimeType)
      ) {
        mimeType = "image/jpeg";
      } else if (
        extension === "png" &&
        ["image/png", ""].includes(mimeType)
      ) {
        mimeType = "image/png";
      } else {
        throw new Error(
          `${file.name}: Only PDF, JPG and PNG are allowed`
        );
      }

      const safeName = file.name
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .slice(-100);

      const storagePath =
        `${orderId}/${i}-${randomUUID()}-${safeName}`;

      const { data, error } = await supabase.storage
        .from(BUCKET)
        .createSignedUploadUrl(storagePath, {
          upsert: false,
        });

      if (error || !data) {
        console.error("Signed upload URL error:", error);

        throw new Error(
          "Could not prepare file upload"
        );
      }

      uploads.push({
        name: file.name,
        size: file.size,
        mimeType,
        storagePath: data.path,
        token: data.token,
      });
    }

    return NextResponse.json({
      success: true,
      orderId,
      uploads,
    });

  } catch (error) {
    console.error("QR upload preparation error:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not prepare upload",
      },
      { status: 400 }
    );
  }
}
