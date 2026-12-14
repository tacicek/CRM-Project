import { Font } from "@react-pdf/renderer";
import type { OfferData } from "../types/offer.types";

// @expo-google-fonts/noto-sans-sc 0.4.4, SIL OFL (see public/fonts/noto-sans-sc).
// The renderer fetches the local font only when it is used in a page style.
const path = "/fonts/noto-sans-sc/NotoSansSC_400Regular.ttf";
Font.register({ family: "Noto Sans SC", src: typeof window === "undefined" ? "public" + path : path });

export function offerFont(data: OfferData) {
  const content = JSON.stringify(data, (key, value) =>
    key === "logo" || key === "qrCodeUrl" || key === "signatureUrl" ? undefined : value);
  return /[\p{Script=Han}\u3000-\u303F\uFF01-\uFF60]/u.test(content)
    ? { fontFamily: ["Helvetica", "Noto Sans SC"] }
    : {};
}
