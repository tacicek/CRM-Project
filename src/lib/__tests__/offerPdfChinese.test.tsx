import { renderToBuffer } from "@react-pdf/renderer";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { expect, it } from "vitest";
import { OfferPDF } from "@/components/pdf/OfferPDF";
import { mapOfferToPdfData } from "@/components/pdf/utils/mapOfferData";

// The input can be correct while the PDF writes WinAnsi bytes instead of Han glyphs.
// Check both the summary and the client block of the rendered Modern template.
it("embeds a Chinese company name in both recipient blocks of an English quote", async () => {
  const companyName = "示例供应链有限公司";
  const data = mapOfferToPdfData({
    id: "12345678-1234-1234-1234-123456789abc",
    language: "en",
    title: "Moving",
    customer_first_name: companyName,
    customer_last_name: "",
    customer_email: "contact@example.invalid",
    customer_address: { street: "示例路", city: "广州市", plz: "510000" },
    company: { company_name: "Demo Transport", plz: "2504", city: "Biel", email: "demo@example.invalid", pdf_template: "modern" },
    subtotal: 500,
    vat_rate: 0,
    vat_amount: 0,
    total: 500,
    created_at: "2026-12-14T12:00:00Z",
    items: [{ description: "Transport", quantity: 1, unit: "Pauschale", unit_price: 500, total: 500 }],
  });
  const bytes = await renderToBuffer(<OfferPDF data={data} />);
  const pdf = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  try {
    const page = await pdf.getPage(1);
    const { items } = await page.getTextContent();
    const text = items.map(item => "str" in item ? item.str : "").join("").replace(/\s/g, "");
    expect(text.toUpperCase()).toContain(`FOR${companyName}`);
    expect(text.toUpperCase()).toContain(`CLIENT${companyName}`);
    expect(text).toContain("示例路");
    expect(text).toContain("广州市");
  } finally {
    await pdf.destroy();
  }
}, 15000);
