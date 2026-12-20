import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";
import { randomUUID } from "crypto";

export const runtime = "nodejs";

const BUCKET = "qr-print-files";
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const MAX_FILES = 10;

export async function POST(request: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const razorpayKeyId = process.env.RAZORPAY_KEY_ID;
  const razorpaySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!supabaseUrl || !serviceRoleKey || !razorpayKeyId || !razorpaySecret) {
    return NextResponse.json(
      { error: "Server configuration missing" },
      { status: 500 }
    );
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  let orderId = "";
  let orderInserted = false;
  const uploadedPaths: string[] = [];

  try {
    const form = await request.formData();

    const files = form.getAll("files").filter(
      (item): item is File => item instanceof File
    );

    if (files.length === 0 || files.length > MAX_FILES) {
      return NextResponse.json(
        { error: "Upload between 1 and 10 files" },
        { status: 400 }
      );
    }

    const printMode = String(form.get("printMode") || "");
    const copies = Number(form.get("copies") || 1);

    const customerName = String(form.get("customerName") || "").trim();
    const phone = String(form.get("phone") || "").trim();

    if (!["bw", "color"].includes(printMode)) {
      return NextResponse.json(
        { error: "Invalid print mode" },
        { status: 400 }
      );
    }

    if (!Number.isInteger(copies) || copies < 1 || copies > 100) {
      return NextResponse.json(
        { error: "Copies must be between 1 and 100" },
        { status: 400 }
      );
    }

    let selections: number[][] = [];

    const selectionsRaw = form.get("selections");

    if (typeof selectionsRaw === "string" && selectionsRaw) {
      selections = JSON.parse(selectionsRaw);

      if (
        !Array.isArray(selections) ||
        selections.some(
          (item) =>
            !Array.isArray(item) ||
            item.some((page) => !Number.isInteger(page))
        )
      ) {
        return NextResponse.json(
          { error: "Invalid page selections" },
          { status: 400 }
        );
      }
    }

    const pricePerPage = printMode === "bw" ? 10 : 15;
    const printerTarget = printMode === "bw" ? "brother" : "epson";

    orderId = `QR-${randomUUID()}`;

    const fileRecords = [];
    let totalSelectedPages = 0;
    let totalFileSize = 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];

      if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
        throw new Error(
          `${file.name}: File must be between 1 byte and 20 MB`
        );
      }

      totalFileSize += file.size;

      const extension = file.name.split(".").pop()?.toLowerCase() || "";

      let mimeType = file.type.toLowerCase();

      if (
        mimeType === "application/pdf" ||
        extension === "pdf"
      ) {
        mimeType = "application/pdf";
      } else if (
        ["image/jpeg", "image/jpg"].includes(mimeType) ||
        ["jpg", "jpeg"].includes(extension)
      ) {
        mimeType = "image/jpeg";
      } else if (
        mimeType === "image/png" ||
        extension === "png"
      ) {
        mimeType = "image/png";
      } else {
        throw new Error(`${file.name}: Only PDF, JPG and PNG are allowed`);
      }

      const bytes = new Uint8Array(await file.arrayBuffer());

      let pageCount = 1;

      if (mimeType === "application/pdf") {
        const pdf = await PDFDocument.load(bytes);
        pageCount = pdf.getPageCount();

        if (pageCount < 1) {
          throw new Error(`${file.name}: PDF has no pages`);
        }
      } else {
        const imagePdf = await PDFDocument.create();

        if (mimeType === "image/png") {
          await imagePdf.embedPng(bytes);
        } else {
          await imagePdf.embedJpg(bytes);
        }
      }

      let selectedPages = selections[i] || [];

      if (selectedPages.length === 0) {
        selectedPages = Array.from(
          { length: pageCount },
          (_, index) => index + 1
        );
      }

      selectedPages = [...new Set(selectedPages)].sort(
        (a, b) => a - b
      );

      if (
        selectedPages.length === 0 ||
        selectedPages.some(
          (page) => page < 1 || page > pageCount
        )
      ) {
        throw new Error(`${file.name}: Invalid selected pages`);
      }

      if (mimeType !== "application/pdf" &&
          (selectedPages.length !== 1 || selectedPages[0] !== 1)) {
        throw new Error(`${file.name}: Images have only one page`);
      }

      totalSelectedPages += selectedPages.length;

      const safeName = file.name
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .slice(-100);

      const storagePath =
        `${orderId}/${i}-${randomUUID()}-${safeName}`;

      const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(storagePath, bytes, {
          contentType: mimeType,
          upsert: false,
        });

      if (uploadError) {
        throw uploadError;
      }

      uploadedPaths.push(storagePath);

      fileRecords.push({
        order_id: orderId,
        storage_path: storagePath,
        original_file_name: file.name,
        mime_type: mimeType,
        file_size: file.size,
        selected_pages: selectedPages,
      });
    }

    const totalAmount =
      totalSelectedPages * copies * pricePerPage;

    const { error: orderError } = await supabase
      .from("qr_print_orders")
      .insert({
        order_id: orderId,
        customer_name: customerName || null,
        phone: phone || null,
        print_mode: printMode,
        printer_target: printerTarget,
        page_count: totalSelectedPages,
        copies,
        price_per_page: pricePerPage,
        total_amount: totalAmount,
        payment_status: "Pending",
        status: "Awaiting Payment",
      });

    if (orderError) {
      throw orderError;
    }

    orderInserted = true;

    const { error: filesError } = await supabase
      .from("qr_print_files")
      .insert(fileRecords);

    if (filesError) {
      throw filesError;
    }

    const razorpayResponse = await fetch(
      "https://api.razorpay.com/v1/orders",
      {
        method: "POST",
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(
              `${razorpayKeyId}:${razorpaySecret}`
            ).toString("base64"),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: Math.round(totalAmount * 100),
          currency: "INR",
          receipt: orderId,
        }),
      }
    );

    const razorpayData = await razorpayResponse.json();

    if (!razorpayResponse.ok || !razorpayData.id) {
      throw new Error("Razorpay order creation failed");
    }

    const { error: updateError } = await supabase
      .from("qr_print_orders")
      .update({
        razorpay_order_id: razorpayData.id,
      })
      .eq("order_id", orderId);

    if (updateError) {
      throw updateError;
    }

    return NextResponse.json({
      success: true,
      order_id: orderId,
      razorpay_order_id: razorpayData.id,
      key_id: razorpayKeyId,
      amount: Math.round(totalAmount * 100),
      currency: "INR",
      page_count: totalSelectedPages,
      copies,
      total_amount: totalAmount,
    });

  } catch (error) {
    console.error("QR print order creation error:", error);

    if (uploadedPaths.length > 0) {
      await supabase.storage
        .from(BUCKET)
        .remove(uploadedPaths);
    }

    if (orderInserted && orderId) {
      await supabase
        .from("qr_print_files")
        .delete()
        .eq("order_id", orderId);

      await supabase
        .from("qr_print_orders")
        .delete()
        .eq("order_id", orderId);
    }

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not create print order",
      },
      { status: 400 }
    );
  }
}
