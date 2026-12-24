import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";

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
    const body = await request.json();

    orderId = String(body.orderId || "");

    if (!/^QR-[0-9a-f-]{36}$/i.test(orderId)) {
      throw new Error("Invalid order ID");
    }

    const files = body.files;

    if (!Array.isArray(files) || files.length < 1 || files.length > MAX_FILES) {
      throw new Error("Upload between 1 and 10 files");
    }

    const printMode = String(body.printMode || "");
    const copies = Number(body.copies || 1);
    const customerName = String(body.customerName || "").trim();
    const phone = String(body.phone || "").trim();

    if (!["bw", "color"].includes(printMode)) {
      throw new Error("Invalid print mode");
    }

    if (!Number.isInteger(copies) || copies < 1 || copies > 100) {
      throw new Error("Copies must be between 1 and 100");
    }

    if (phone && !/^[6-9]\d{9}$/.test(phone)) {
      throw new Error("Invalid mobile number");
    }

    const databasePrintMode =
      printMode === "bw" ? "black_white" : "colour";

    const firstPagePrice = printMode === "bw" ? 10 : 15;
    const additionalPagePrice = printMode === "bw" ? 5 : 10;
    const printerTarget = printMode === "bw" ? "brother" : "epson";

    const fileRecords = [];
    let totalSelectedPages = 0;

    for (const file of files) {
      if (
        !file ||
        typeof file.name !== "string" ||
        typeof file.storagePath !== "string" ||
        typeof file.mimeType !== "string" ||
        typeof file.size !== "number" ||
        !Array.isArray(file.selectedPages)
      ) {
        throw new Error("Invalid uploaded file information");
      }

      if (
        !file.storagePath.startsWith(`${orderId}/`) ||
        file.size <= 0 ||
        file.size > MAX_FILE_SIZE
      ) {
        throw new Error(`${file.name}: Invalid file or file size`);
      }

      // Cleanup-এর জন্য আপলোড করা ফাইলের পাথ সংরক্ষণ
      uploadedPaths.push(file.storagePath);

      const mimeType = file.mimeType.toLowerCase();

      if (!["application/pdf", "image/jpeg", "image/png"].includes(mimeType)) {
        throw new Error(`${file.name}: Unsupported file type`);
      }

      const { data: downloadedFile, error: downloadError } =
        await supabase.storage.from(BUCKET).download(file.storagePath);

      if (downloadError || !downloadedFile) {
        throw new Error(`${file.name}: Uploaded file not found`);
      }

      if (
        downloadedFile.size <= 0 ||
        downloadedFile.size > MAX_FILE_SIZE ||
        downloadedFile.size !== file.size
      ) {
        throw new Error(`${file.name}: Uploaded file size mismatch`);
      }

      const bytes = new Uint8Array(await downloadedFile.arrayBuffer());

      let pageCount = 1;

      if (mimeType === "application/pdf") {
        const pdf = await PDFDocument.load(bytes);
        pageCount = pdf.getPageCount();

        if (pageCount < 1) {
          throw new Error(`${file.name}: PDF has no pages`);
        }
      }

      // নির্বাচিত পৃষ্ঠার টাইপ যাচাই
      const rawSelectedPages: unknown[] = file.selectedPages;

      if (
        !rawSelectedPages.every(
          (page): page is number => typeof page === "number"
        )
      ) {
        throw new Error(`${file.name}: Invalid selected pages`);
      }

      // Duplicate পৃষ্ঠা বাদ দিয়ে সঠিক ক্রমে সাজানো
      const selectedPages: number[] = Array.from(
        new Set<number>(rawSelectedPages)
      ).sort((a: number, b: number) => a - b);

      if (
        selectedPages.length === 0 ||
        selectedPages.some(
          (page: number) =>
            !Number.isInteger(page) ||
            page < 1 ||
            page > pageCount
        )
      ) {
        throw new Error(`${file.name}: Invalid selected pages`);
      }

      if (
        mimeType !== "application/pdf" &&
        (selectedPages.length !== 1 || selectedPages[0] !== 1)
      ) {
        throw new Error(`${file.name}: Images have only one page`);
      }

      totalSelectedPages += selectedPages.length;

      fileRecords.push({
        order_id: orderId,
        storage_path: file.storagePath,
        original_file_name: file.name,
        mime_type: mimeType,
        file_size: file.size,
        selected_pages: selectedPages,
      });
    }

    // মোট প্রিন্ট পৃষ্ঠা = নির্বাচিত পৃষ্ঠা × কপি
    const totalPrintPages = totalSelectedPages * copies;

    // প্রথম পৃষ্ঠার দাম পুরো অর্ডারে একবার, বাকি পৃষ্ঠাগুলির আলাদা দাম
    const totalAmount =
      firstPagePrice + (totalPrintPages - 1) * additionalPagePrice;

    const { error: orderError } = await supabase
      .from("qr_print_orders")
      .insert({
        order_id: orderId,
        customer_name: customerName || null,
        phone: phone || null,
        print_mode: databasePrintMode,
        printer_target: printerTarget,
        page_count: totalSelectedPages,
        copies,
        price_per_page: firstPagePrice,
        total_amount: totalAmount,
        payment_status: "Pending",
        status: "Awaiting Payment",
      });

    if (orderError) throw orderError;

    orderInserted = true;

    const { error: filesError } = await supabase
      .from("qr_print_files")
      .insert(fileRecords);

    if (filesError) throw filesError;

    const amountInPaise = Math.round(totalAmount * 100);

    const razorpayResponse = await fetch(
      "https://api.razorpay.com/v1/orders",
      {
        method: "POST",
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(`${razorpayKeyId}:${razorpaySecret}`).toString("base64"),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: amountInPaise,
          currency: "INR",
          receipt: orderId,
        }),
      }
    );

    const razorpayData = await razorpayResponse.json();

    if (!razorpayResponse.ok || !razorpayData.id) {
      console.error("Razorpay error:", razorpayData);

      throw new Error(
        razorpayData.error?.description || "Razorpay order creation failed"
      );
    }

    const { error: updateError } = await supabase
      .from("qr_print_orders")
      .update({ razorpay_order_id: razorpayData.id })
      .eq("order_id", orderId);

    if (updateError) throw updateError;

    return NextResponse.json({
      success: true,
      orderId,
      order_id: orderId,
      razorpayOrderId: razorpayData.id,
      razorpay_order_id: razorpayData.id,
      keyId: razorpayKeyId,
      key_id: razorpayKeyId,
      amount: amountInPaise,
      currency: "INR",
      page_count: totalSelectedPages,
      copies,
      total_print_pages: totalPrintPages,
      total_amount: totalAmount,
    });

  } catch (error) {
    console.error("QR print order creation error:", error);

    if (uploadedPaths.length > 0) {
      const { error: cleanupError } = await supabase.storage
        .from(BUCKET)
        .remove(uploadedPaths);

      if (cleanupError) {
        console.error("QR uploaded file cleanup error:", cleanupError);
      }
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