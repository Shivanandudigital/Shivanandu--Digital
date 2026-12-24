"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";

type PrintFile = {
  file: File;
  pageCount: number;
  selectedPages: number[];
};

declare global {
  interface Window {
    Razorpay: any;
  }
}

export default function PrintPage() {
  const [files, setFiles] = useState<PrintFile[]>([]);
  const [copies, setCopies] = useState(1);
  const [printMode, setPrintMode] = useState<"bw" | "color">("bw");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");

  const firstPagePrice = printMode === "bw" ? 10 : 15;
  const additionalPagePrice = printMode === "bw" ? 5 : 10;

  const selectedPageCount = useMemo(
    () => files.reduce((sum, item) => sum + item.selectedPages.length, 0),
    [files]
  );

  const totalPrintPages = selectedPageCount * copies;

  const totalAmount =
    totalPrintPages > 0
      ? firstPagePrice + (totalPrintPages - 1) * additionalPagePrice
      : 0;

  useEffect(() => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    document.body.appendChild(script);

    return () => {
      if (document.body.contains(script)) {
        document.body.removeChild(script);
      }
    };
  }, []);

  function getMimeType(file: File) {
    const extension = file.name.split(".").pop()?.toLowerCase();

    if (extension === "pdf") return "application/pdf";
    if (["jpg", "jpeg"].includes(extension || "")) return "image/jpeg";
    if (extension === "png") return "image/png";

    return file.type;
  }

  async function handleFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files || []);

    if (!selected.length) return;

    if (files.length + selected.length > 10) {
      setMessage("সর্বোচ্চ ১০টি ফাইল আপলোড করা যাবে।");
      event.target.value = "";
      return;
    }

    setLoading(true);
    setMessage("ফাইল পরীক্ষা করা হচ্ছে...");

    try {
      const newFiles: PrintFile[] = [];

      for (const file of selected) {
        if (file.size <= 0 || file.size > 20 * 1024 * 1024) {
          throw new Error(`${file.name}: ফাইলের সাইজ ২০ MB-এর মধ্যে হতে হবে।`);
        }

        const mimeType = getMimeType(file);

        if (mimeType === "application/pdf") {
          const bytes = await file.arrayBuffer();
          const pdf = await PDFDocument.load(bytes);
          const pageCount = pdf.getPageCount();

          if (pageCount < 1) {
            throw new Error(`${file.name}: PDF-এ কোনো পৃষ্ঠা নেই।`);
          }

          newFiles.push({
            file,
            pageCount,
            selectedPages: Array.from(
              { length: pageCount },
              (_, index) => index + 1
            ),
          });
        } else if (["image/jpeg", "image/png"].includes(mimeType)) {
          newFiles.push({
            file,
            pageCount: 1,
            selectedPages: [1],
          });
        } else {
          throw new Error(`${file.name}: শুধু PDF, JPG বা PNG গ্রহণযোগ্য।`);
        }
      }

      setFiles((previous) => [...previous, ...newFiles]);
      setMessage("ফাইল সফলভাবে যুক্ত হয়েছে।");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "ফাইল পড়তে সমস্যা হয়েছে।"
      );
    } finally {
      setLoading(false);
      event.target.value = "";
    }
  }

  function togglePage(fileIndex: number, page: number) {
    setFiles((previous) =>
      previous.map((item, index) => {
        if (index !== fileIndex) return item;

        const exists = item.selectedPages.includes(page);

        return {
          ...item,
          selectedPages: exists
            ? item.selectedPages.filter((p) => p !== page)
            : [...item.selectedPages, page].sort((a, b) => a - b),
        };
      })
    );
  }

  function toggleAll(fileIndex: number) {
    setFiles((previous) =>
      previous.map((item, index) => {
        if (index !== fileIndex) return item;

        return {
          ...item,
          selectedPages:
            item.selectedPages.length === item.pageCount
              ? []
              : Array.from({ length: item.pageCount }, (_, i) => i + 1),
        };
      })
    );
  }

  function removeFile(fileIndex: number) {
    setFiles((previous) => previous.filter((_, i) => i !== fileIndex));
  }

  async function startPayment() {
    if (!files.length) {
      setMessage("প্রথমে ফাইল আপলোড করুন।");
      return;
    }

    if (selectedPageCount === 0) {
      setMessage("অন্তত একটি পৃষ্ঠা নির্বাচন করুন।");
      return;
    }

    if (copies < 1 || copies > 100) {
      setMessage("কপি সংখ্যা ১ থেকে ১০০-এর মধ্যে দিন।");
      return;
    }

    if (phone && !/^[6-9]\d{9}$/.test(phone)) {
      setMessage("সঠিক ১০ সংখ্যার মোবাইল নম্বর দিন।");
      return;
    }

    if (!window.Razorpay) {
      setMessage("পেমেন্ট ব্যবস্থা লোড হয়নি। আবার চেষ্টা করুন।");
      return;
    }

    setLoading(true);

    try {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const publishableKey =
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

      if (!supabaseUrl || !publishableKey) {
        throw new Error("Supabase public configuration missing");
      }

      const supabase = createClient(supabaseUrl, publishableKey);

      setMessage("ফাইল আপলোডের ব্যবস্থা তৈরি হচ্ছে...");

      const prepareResponse = await fetch("/api/qr-print-upload-url", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          files: files.map((item) => ({
            name: item.file.name,
            size: item.file.size,
            type: getMimeType(item.file),
          })),
        }),
      });

      const prepareData = await prepareResponse.json();

      if (!prepareResponse.ok || !prepareData.success) {
        throw new Error(prepareData.error || "ফাইল আপলোড প্রস্তুত করা যায়নি।");
      }

      if (
        !prepareData.orderId ||
        !Array.isArray(prepareData.uploads) ||
        prepareData.uploads.length !== files.length
      ) {
        throw new Error("Upload information is incomplete.");
      }

      const uploadedFiles = [];

      for (let i = 0; i < files.length; i++) {
        const item = files[i];
        const upload = prepareData.uploads[i];

        setMessage(
          `ফাইল আপলোড হচ্ছে: ${i + 1}/${files.length} — ${item.file.name}`
        );

        const { error: uploadError } = await supabase.storage
          .from("qr-print-files")
          .uploadToSignedUrl(
            upload.storagePath,
            upload.token,
            item.file,
            {
              contentType: getMimeType(item.file),
              upsert: false,
            }
          );

        if (uploadError) {
          throw new Error(
            `${item.file.name}: আপলোড ব্যর্থ হয়েছে। ${uploadError.message}`
          );
        }

        uploadedFiles.push({
          name: item.file.name,
          size: item.file.size,
          mimeType: getMimeType(item.file),
          storagePath: upload.storagePath,
          selectedPages: item.selectedPages,
        });
      }

      setMessage("অর্ডার তৈরি হচ্ছে...");

      const response = await fetch("/api/qr-print-create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          orderId: prepareData.orderId,
          files: uploadedFiles,
          printMode,
          copies,
          customerName,
          phone,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "অর্ডার তৈরি করা যায়নি।");
      }

      const razorpayOrderId =
        data.razorpayOrderId || data.razorpay_order_id;

      const keyId = data.keyId || data.key_id;

      if (!razorpayOrderId || !keyId) {
        throw new Error("পেমেন্ট অর্ডারের তথ্য পাওয়া যায়নি।");
      }

      const options = {
        key: keyId,
        amount: data.amount,
        currency: "INR",
        name: "Shivanandu Digital Center",
        description: "QR Self-Service Printing",
        order_id: razorpayOrderId,

        handler: async (payment: any) => {
          try {
            setMessage("পেমেন্ট যাচাই হচ্ছে...");

            const verifyResponse = await fetch("/api/qr-print-verify", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                orderId: prepareData.orderId,
                razorpay_order_id: payment.razorpay_order_id,
                razorpay_payment_id: payment.razorpay_payment_id,
                razorpay_signature: payment.razorpay_signature,
              }),
            });

            const verifyData = await verifyResponse.json();

            if (!verifyResponse.ok || !verifyData.success) {
              throw new Error(
                verifyData.error || "পেমেন্ট যাচাই করা যায়নি।"
              );
            }

            setMessage(
              `পেমেন্ট সফল! আপনার অর্ডার নম্বর: ${prepareData.orderId}। প্রিন্টের জন্য পাঠানো হয়েছে।`
            );

            setFiles([]);
            setCopies(1);
          } catch (error) {
            setMessage(
              error instanceof Error
                ? error.message
                : "পেমেন্ট যাচাই করতে সমস্যা হয়েছে।"
            );
          }
        },

        modal: {
          ondismiss: () => {
            setMessage("পেমেন্ট সম্পূর্ণ হয়নি। অর্ডারটি পেমেন্টের অপেক্ষায় আছে।");
          },
        },

        theme: {
          color: "#173b72",
        },
      };

      const paymentWindow = new window.Razorpay(options);

      paymentWindow.on("payment.failed", (result: any) => {
        setMessage(
          result.error?.description || "পেমেন্ট ব্যর্থ হয়েছে। আবার চেষ্টা করুন।"
        );
      });

      paymentWindow.open();
      setMessage("পেমেন্ট উইন্ডো খোলা হচ্ছে...");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "সমস্যা হয়েছে। আবার চেষ্টা করুন।"
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-2xl">
        <header className="mb-7 rounded-2xl bg-blue-950 p-6 text-center text-white shadow-lg">
          <h1 className="text-2xl font-bold">
            Shivanandu Digital Center
          </h1>
          <p className="mt-2 text-sm text-blue-100">
            Online Self-Service Printing
          </p>
          <p className="mt-3 text-xs text-blue-200">
            Upload • Select Pages • Pay • Print
          </p>
        </header>

        <section className="space-y-6 rounded-2xl bg-white p-5 shadow-sm sm:p-7">
          <div>
            <h2 className="mb-3 text-lg font-bold">১. ফাইল আপলোড করুন</h2>
            <label className="flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-blue-300 bg-blue-50 p-7 text-center">
              <span className="text-3xl">📄</span>
              <span className="mt-2 font-semibold">
                PDF / JPG / PNG নির্বাচন করুন
              </span>
              <span className="mt-1 text-xs text-slate-500">
                সর্বোচ্চ ১০টি ফাইল, প্রতিটি সর্বোচ্চ ২০ MB
              </span>
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                multiple
                className="hidden"
                onChange={handleFiles}
                disabled={loading}
              />
            </label>
          </div>

          {files.map((item, fileIndex) => (
            <div
              key={`${item.file.name}-${fileIndex}`}
              className="rounded-xl border p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-all font-semibold">{item.file.name}</p>
                  <p className="text-xs text-slate-500">
                    মোট {item.pageCount} পৃষ্ঠা
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => removeFile(fileIndex)}
                  disabled={loading}
                  className="shrink-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600"
                >
                  মুছুন
                </button>
              </div>

              <div className="my-3 flex items-center justify-between">
                <span className="text-sm font-semibold">পৃষ্ঠা নির্বাচন</span>
                <button
                  type="button"
                  onClick={() => toggleAll(fileIndex)}
                  disabled={loading}
                  className="text-sm font-semibold text-blue-700"
                >
                  {item.selectedPages.length === item.pageCount
                    ? "সব বাদ দিন"
                    : "Select All"}
                </button>
              </div>

              <div className="grid grid-cols-5 gap-2 sm:grid-cols-8">
                {Array.from({ length: item.pageCount }, (_, i) => i + 1).map(
                  (page) => (
                    <button
                      key={page}
                      type="button"
                      disabled={loading}
                      onClick={() => togglePage(fileIndex, page)}
                      className={`rounded-lg border py-2 text-sm font-medium ${
                        item.selectedPages.includes(page)
                          ? "border-blue-700 bg-blue-700 text-white"
                          : "border-slate-200 bg-white text-slate-700"
                      }`}
                    >
                      {page}
                    </button>
                  )
                )}
              </div>

              <p className="mt-3 text-xs text-slate-500">
                নির্বাচিত: {item.selectedPages.length} / {item.pageCount}
              </p>
            </div>
          ))}

          <div>
            <h2 className="mb-3 text-lg font-bold">২. প্রিন্টের ধরন</h2>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={loading}
                onClick={() => setPrintMode("bw")}
                className={`rounded-xl border p-4 ${
                  printMode === "bw"
                    ? "border-blue-700 bg-blue-50 ring-2 ring-blue-600"
                    : "border-slate-200"
                }`}
              >
                <span className="block text-2xl">⚫</span>
                <span className="mt-1 block font-bold">সাদা-কালো</span>
                <span className="text-sm">
                  প্রথম পৃষ্ঠা ₹১০, পরের পৃষ্ঠা ₹৫
                </span>
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={() => setPrintMode("color")}
                className={`rounded-xl border p-4 ${
                  printMode === "color"
                    ? "border-blue-700 bg-blue-50 ring-2 ring-blue-600"
                    : "border-slate-200"
                }`}
              >
                <span className="block text-2xl">🌈</span>
                <span className="mt-1 block font-bold">কালার</span>
                <span className="text-sm">
                  প্রথম পৃষ্ঠা ₹১৫, পরের পৃষ্ঠা ₹১০
                </span>
              </button>
            </div>
          </div>

          <div>
            <h2 className="mb-3 text-lg font-bold">৩. কপি সংখ্যা</h2>
            <input
              type="number"
              min="1"
              max="100"
              value={copies}
              disabled={loading}
              onChange={(e) =>
                setCopies(
                  Math.max(1, Math.min(100, Number(e.target.value) || 1))
                )
              }
              className="w-full rounded-xl border border-slate-300 p-3 text-lg"
            />
          </div>

          <div>
            <h2 className="mb-3 text-lg font-bold">
              ৪. গ্রাহকের তথ্য (ঐচ্ছিক)
            </h2>
            <input
              type="text"
              placeholder="আপনার নাম"
              value={customerName}
              disabled={loading}
              onChange={(e) => setCustomerName(e.target.value)}
              className="mb-3 w-full rounded-xl border border-slate-300 p-3"
            />
            <input
              type="tel"
              placeholder="১০ সংখ্যার মোবাইল নম্বর"
              value={phone}
              disabled={loading}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={10}
              className="w-full rounded-xl border border-slate-300 p-3"
            />
          </div>

          <div className="rounded-xl bg-slate-100 p-5">
            <h2 className="mb-3 font-bold">অর্ডারের হিসাব</h2>
            <div className="flex justify-between py-1 text-sm">
              <span>নির্বাচিত পৃষ্ঠা</span>
              <span>{selectedPageCount}</span>
            </div>
            <div className="flex justify-between py-1 text-sm">
              <span>কপি সংখ্যা</span>
              <span>{copies}</span>
            </div>
            <div className="flex justify-between py-1 text-sm">
              <span>মোট প্রিন্ট পৃষ্ঠা</span>
              <span>{totalPrintPages}</span>
            </div>
            <div className="flex justify-between py-1 text-sm">
              <span>প্রথম পৃষ্ঠার মূল্য</span>
              <span>₹{totalPrintPages > 0 ? firstPagePrice : 0}</span>
            </div>
            <div className="flex justify-between py-1 text-sm">
              <span>
                বাকি {Math.max(0, totalPrintPages - 1)} পৃষ্ঠা × ₹{additionalPagePrice}
              </span>
              <span>
                ₹{Math.max(0, totalPrintPages - 1) * additionalPagePrice}
              </span>
            </div>
            <div className="mt-3 flex justify-between border-t border-slate-300 pt-3 text-xl font-bold">
              <span>মোট টাকা</span>
              <span>₹{totalAmount}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={startPayment}
            disabled={loading || files.length === 0 || selectedPageCount === 0}
            className="w-full rounded-xl bg-blue-800 px-5 py-4 font-bold text-white shadow hover:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "অপেক্ষা করুন..." : `পেমেন্ট করুন ₹${totalAmount}`}
          </button>

          {message && (
            <p className="break-words rounded-lg bg-blue-50 p-3 text-center text-sm text-blue-900">
              {message}
            </p>
          )}
        </section>

        <footer className="mt-5 text-center text-xs text-slate-500">
          Shivanandu Digital Center • Secure Online Printing
        </footer>
      </div>
    </main>
  );
}